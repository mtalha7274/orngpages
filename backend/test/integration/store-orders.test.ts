import {
  DEFAULT_STORE_SETTINGS,
  ordersCeiling,
  RETIRED_CAPABILITIES,
  StoreSettingsSchema,
} from '@repo/shared/app';
import express from 'express';
import Redis from 'ioredis';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentsBridge } from '../../src/apps/app-api/payments-bridge';
import { STRIPE_WEBHOOK_PATH } from '../../src/apps/app-api/stripe-webhook.controller';
import { CardPaymentsService } from '../../src/apps/payments/card-payments.service';
import { signStripePayload } from '../../src/apps/payments/stripe-client';
import { AppDbService } from '../../src/apps/app-db.service';
import { AppRecordsService } from '../../src/apps/app-records.service';
import { storeRecipeEdits } from '../../src/apps/recipes/store-recipe';
import { orderToken } from '../../src/apps/store/store-core';
import { previewUrlFor } from '../../src/preview/preview-token';
import { ProjectCapabilitiesService } from '../../src/apps/capabilities/project-capabilities.service';
import { OrdersTableService } from '../../src/apps/store/orders-table';
import { StoreOwnerService } from '../../src/apps/store/store-owner.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { applyHttpHardening } from '../../src/common/http-hardening';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  AppOrderEntity,
  AppPaymentEventEntity,
  ENTITIES,
  ProjectEntity,
  SiteSecretEntity,
  SiteSecretEventEntity,
  SubscriptionEntity,
} from '../../src/database/entities';
import { DeploymentsService } from '../../src/publishing/deployments.service';
import { sitesTestModule } from '../sites-app';
import { StorageService } from '../../src/storage/storage.service';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/**
 * STORE-REMOVAL-PLAN SX1: the store is retired and takes no orders, so the tests that place one are skipped; they run
 * again if the store comes back (`it.skipIf(retired)`). What still holds (the owner's orders, settings, paging) runs as before.
 */
const retired = RETIRED_CAPABILITIES.includes('store');

/** DY4.7 helpers: a fake Stripe's JSON answers, a webhook event body, and Stripe's clock. */
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const event = (type: string, object: Record<string, unknown>, id = `evt_${Math.random()}`) =>
  JSON.stringify({ id, type, livemode: false, data: { object } });
const now = () => Math.floor(Date.now() / 1000);
/** An event on our Stripe App's webhook, from a connected account. */
const appEvent = (type: string, object: Record<string, unknown>, account = 'acct_app') =>
  JSON.stringify({
    id: `evt_${Math.random()}`,
    type,
    account,
    livemode: false,
    data: { object },
  });

/**
 * DYNAMIC-SITES-PLAN DY3.14: the store's critical paths against a real published store, served by a `sites` instance
 * with the App API mounted: prices come only from records, the last item goes to one buyer, custom-domain orders take
 * no stock and stay out of the owner's list until confirmed, cancelling returns stock, and the limits hold.
 */
describe('store orders (DY3.14)', () => {
  let testApp: TestApp;
  let site: NestExpressApplication;
  let dataSource: DataSource;
  let redis: Redis;
  let records: AppRecordsService;
  let owner: StoreOwnerService;
  let project: ProjectEntity;
  let host: string;
  let ringId: string;
  let shirtId: string;
  let shirtLargeId: string;
  let shirtMediumId: string;

  const post = (path: string, body: object, onHost = host) =>
    request(site.getHttpServer()).post(path).set('Host', onHost).send(body);
  const order = (
    lines: { productId: string; variantId?: string | null; quantity: number }[],
    expectedTotal: number,
    extra: Record<string, unknown> = {},
    onHost = host,
  ) =>
    post(
      '/_api/v1/store/orders',
      {
        lines,
        fulfilment: 'PICKUP',
        customer: { name: 'Sam Buyer', email: 'sam@example.com' },
        expectedTotal,
        startedAt: Date.now() - 10_000,
        ...extra,
      },
      onHost,
    );
  /** A tracked record's stock. */
  const stockOf = async (id: string): Promise<number> => {
    const rows: { stock: number | null }[] = await dataSource.query(
      `SELECT stock FROM app_records WHERE id = $1`,
      [id],
    );
    return rows[0]!.stock!;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    // DY4: the worker's side of card payments, called directly (no worker runs in these tests).
    const payments = testApp.app.get(CardPaymentsService);
    const bridge: Pick<PaymentsBridge, 'checkout' | 'release' | 'webhook'> = {
      checkout: (job) => payments.createCheckout(job),
      release: (job) => payments.release(job),
      webhook: (job) => payments.handleWebhook(job),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [await sitesTestModule({ withAppApi: true })],
    })
      .overrideProvider(StorageService)
      .useValue(testApp.storage)
      .overrideProvider(PaymentsBridge)
      .useValue(bridge)
      .compile();
    site = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    site.use(STRIPE_WEBHOOK_PATH, express.raw({ type: () => true, limit: '256kb' }));
    site.use(express.json({ limit: '32kb' }));
    applyHttpHardening(site, { ownCsp: true });
    await site.init();

    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    redis = new Redis(process.env.REDIS_URL!);
    const code = testApp.app.get(CodeStoreService);
    records = testApp.app.get(AppRecordsService);
    owner = testApp.app.get(StoreOwnerService);

    const user = await userFactory(dataSource)();
    // Stores are on Pro (DY3.12).
    const subscriptions = dataSource.getRepository(SubscriptionEntity);
    await subscriptions.save(
      subscriptions.create({
        userId: user.id,
        status: 'active',
        plan: 'pro',
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
      }),
    );
    project = await projectFactory(dataSource)({ userId: user.id });
    for (const [position, type] of (
      ['navbar', 'hero', 'contact-form', 'footer'] as const
    ).entries()) {
      await sectionFactory(dataSource)({ projectId: project.id, type, order: position }); // eslint-disable-line no-await-in-loop
    }
    await code.ensureCode(project.id);
    const recipe = await storeRecipeEdits(await code.readFiles(project.id));
    const added = await code.applyEdits(project.id, user.id, recipe.edits, {
      source: 'AI',
      summary: 'shop',
    });
    if (!added.ok) {
      throw new Error('adding the shop failed');
    }
    const meta = { source: 'OWNER' as const, userId: user.id };
    const created = await records.create(
      project.id,
      user.id,
      'products',
      [
        { name: 'Silver ring', price: 1200, stock: 1 },
        { name: 'T-shirt', price: 2000, options: [{ name: 'Size', values: ['M', 'L'] }] },
      ],
      meta,
    );
    [ringId, shirtId] = created.records.map((record) => record.id) as [string, string];
    const variants = await records.create(
      project.id,
      user.id,
      'variants',
      [
        { product: shirtId, options: { Size: 'M' }, stock: 5 },
        { product: shirtId, options: { Size: 'L' }, price: 2500, stock: 5 },
      ],
      meta,
    );
    shirtLargeId = variants.records[1]!.id;
    shirtMediumId = variants.records[0]!.id;

    host = `${project.slug}.${testApp.app.get(AppConfigService).get('core').ROOT_DOMAIN}`;
    const deployments = testApp.app.get(DeploymentsService);
    const fresh = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    const deployment = await deployments.create(fresh, 'OWNER');
    await deployments.runPublishJob(deployment.id);
    project = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
  }, 180_000);

  beforeEach(async () => {
    const keys = await redis.keys('store-rate:*');
    if (keys.length) {
      await redis.del(...keys);
    }
  });

  afterAll(async () => {
    await redis?.quit();
    await site?.close();
    await dataSource?.destroy();
    await testApp?.close();
    await closeResetStateConnection();
  });

  it('quotes from records: product and variant prices, problems per line', async () => {
    const quote = await post('/_api/v1/store/quote', {
      lines: [
        { productId: ringId, quantity: 2 },
        { productId: shirtId, variantId: shirtLargeId, quantity: 1 },
        { productId: shirtId, quantity: 1 },
      ],
    }).expect(200);
    expect(quote.body.lines[0].problem).toEqual({ kind: 'insufficient', available: 1 });
    expect(quote.body.lines[1]).toMatchObject({
      unitPrice: 2500,
      optionsLabel: 'L',
      problem: null,
    });
    // A product with options can't be ordered without choosing one.
    expect(quote.body.lines[2].problem).toEqual({ kind: 'unavailable' });
    expect(quote.body.ok).toBe(false);
  });

  it.skipIf(retired)(
    'ignores prices from the browser: a tampered total is refused with the real quote',
    async () => {
      const response = await order(
        [{ productId: shirtId, variantId: shirtLargeId, quantity: 1, unitPrice: 1 } as never],
        100,
      ).expect(409);
      expect(response.body.error.code).toBe('PRICE_CHANGED');
      expect(response.body.error.details.quote.total).toBe(2500);
      expect(await stockOf(shirtLargeId)).toBe(5);
    },
  );

  it.skipIf(retired)(
    'places an order on a platform host: numbered, priced by the server, stock taken',
    async () => {
      const response = await order(
        [{ productId: shirtId, variantId: shirtLargeId, quantity: 2 }],
        5000,
      ).expect(200);
      expect(response.body).toMatchObject({ status: 'placed', number: 1001 });
      expect(response.body.orderUrl).toMatch(/^\/order\?o=[0-9a-f-]{36}&t=/);
      expect(await stockOf(shirtLargeId)).toBe(3);

      const url = new URL(response.body.orderUrl as string, 'https://x');
      const page = await request(site.getHttpServer())
        .get(`/_api/v1/store/orders/${url.searchParams.get('o')}?t=${url.searchParams.get('t')}`)
        .set('Host', host)
        .expect(200);
      expect(page.body).toMatchObject({
        number: 1001,
        total: 5000,
        status: 'NEW',
        awaitingConfirmation: false,
      });
      // A wrong token finds nothing.
      await request(site.getHttpServer())
        .get(`/_api/v1/store/orders/${url.searchParams.get('o')}?t=wrong`)
        .set('Host', host)
        .expect(404);
    },
  );

  it.skipIf(retired)('gives the last item to one of two buyers ordering at once', async () => {
    const results = await Promise.all([
      order([{ productId: ringId, quantity: 1 }], 1200),
      order([{ productId: ringId, quantity: 1 }], 1200, {
        customer: { name: 'Alex', email: 'alex@example.com' },
      }),
    ]);
    const statuses = results.map((result) => result.status).toSorted((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)!.body.error.code).toBe('OUT_OF_STOCK');
    expect(await stockOf(ringId)).toBe(0);
  });

  it('pretends to accept trapped orders and creates nothing', async () => {
    const before = await dataSource.getRepository(AppOrderEntity).count();
    const trapped = await order(
      [{ productId: shirtId, variantId: shirtLargeId, quantity: 1 }],
      2500,
      {
        website: 'http://spam.example',
      },
    ).expect(200);
    expect(trapped.body.status).toBe('confirm_email');
    const tooFast = await order(
      [{ productId: shirtId, variantId: shirtLargeId, quantity: 1 }],
      2500,
      {
        startedAt: Date.now(),
      },
    ).expect(200);
    expect(tooFast.body.status).toBe('confirm_email');
    expect(await dataSource.getRepository(AppOrderEntity).count()).toBe(before);
  });

  it.skipIf(retired)('cancelling an order returns its stock', async () => {
    const page = await owner.list(project, { status: 'NEW' });
    const placed = page.items.find((item) => item.number === 1001)!;
    const before = await stockOf(shirtLargeId);
    const cancelled = await owner.setStatus(project, placed.id, {
      status: 'CANCELLED',
      message: 'Sorry!',
    });
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelMessage: 'Sorry!' });
    expect(await stockOf(shirtLargeId)).toBe(before + 2);
    await expect(owner.setStatus(project, placed.id, { status: 'READY' })).rejects.toThrow(
      /can't be marked ready/,
    );
  });

  it.skipIf(retired)(
    'on a custom domain: no stock until the buyer confirms, invisible to the owner until then',
    async () => {
      const customHost = `shop-${project.slug}.example`;
      await dataSource
        .getRepository(ProjectEntity)
        .update(project.id, { customDomain: customHost });
      const before = await stockOf(shirtLargeId);
      const ordersBefore = (await owner.list(project, {})).counts;

      const response = await order(
        [{ productId: shirtId, variantId: shirtLargeId, quantity: 1 }],
        2500,
        {},
        customHost,
      ).expect(200);
      expect(response.body).toMatchObject({ status: 'confirm_email', email: 'sam@example.com' });
      expect(await stockOf(shirtLargeId)).toBe(before);
      expect((await owner.list(project, {})).counts).toEqual(ordersBefore);

      // The buyer confirms from the email link (the token is derived from the order id).
      const orderId = response.body.orderId as string;
      const token = orderToken(
        orderId,
        testApp.app.get(AppConfigService).get('store').STORE_LINK_SECRET,
      );
      const confirmed = await post(
        `/_api/v1/store/orders/${orderId}/confirm`,
        { token },
        customHost,
      ).expect(200);
      expect(confirmed.body).toMatchObject({ awaitingConfirmation: false, status: 'NEW' });
      expect(await stockOf(shirtLargeId)).toBe(before - 1);
      expect(
        (await owner.list(project, { status: 'NEW' })).items.some((item) => item.id === orderId),
      ).toBe(true);
      // Confirming twice changes nothing.
      await post(`/_api/v1/store/orders/${orderId}/confirm`, { token }, customHost).expect(200);
      expect(await stockOf(shirtLargeId)).toBe(before - 1);

      await dataSource.getRepository(ProjectEntity).update(project.id, { customDomain: null });
    },
  );

  it('keeps every order on the app role, scoped to its site', async () => {
    const db = testApp.app.get(AppDbService);
    const other = await projectFactory(dataSource)({ userId: project.userId });
    const seen = await db.withAppScope(other.id, 'live', (scope) =>
      scope.manager.query(`SELECT count(*)::int AS n FROM app_orders`),
    );
    expect(seen).toEqual([{ n: 0 }]);
  });

  it.skipIf(retired)(
    'STORE-RETURN-PLAN SR0.1: Starter takes orders like every paid plan',
    async () => {
      await dataSource
        .getRepository(SubscriptionEntity)
        .update({ userId: project.userId }, { plan: 'starter' });
      const info = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', host)
        .expect(200);
      expect(info.body.open).toBe(true);
      await dataSource
        .getRepository(SubscriptionEntity)
        .update({ userId: project.userId }, { plan: 'pro' });
    },
  );

  it.skipIf(retired)(
    'SR8: a bank transfer order shows the details with its number as the reference',
    async () => {
      const settings = StoreSettingsSchema.parse(
        (await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id }))
          .storeSettings ?? DEFAULT_STORE_SETTINGS,
      );
      await dataSource.getRepository(ProjectEntity).update(project.id, {
        storeSettings: {
          ...settings,
          payments: {
            ...settings.payments,
            bankTransfer: { enabled: true, details: 'Meezan Bank, PK00 1234' },
          },
        },
      });
      const info = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', host)
        .expect(200);
      expect(info.body.payments.map((option: { choice: string }) => option.choice)).toContain(
        'BANK_TRANSFER',
      );
      const response = await order(
        [{ productId: shirtId, variantId: shirtLargeId, quantity: 1 }],
        2500,
        {
          payment: 'BANK_TRANSFER',
        },
      ).expect(200);
      const url = new URL(response.body.orderUrl as string, 'https://x');
      const page = await request(site.getHttpServer())
        .get(`/_api/v1/store/orders/${url.searchParams.get('o')}?t=${url.searchParams.get('t')}`)
        .set('Host', host)
        .expect(200);
      expect(page.body).toMatchObject({
        paymentMethod: 'BANK_TRANSFER',
        paymentLabel: 'Bank transfer',
        paymentStatus: 'UNPAID',
      });
      expect(page.body.paymentInstructions).toContain('Meezan Bank, PK00 1234');
      expect(page.body.paymentInstructions).toContain(
        `Use your order number, ${response.body.number}, as the payment reference.`,
      );
      await dataSource.getRepository(ProjectEntity).update(project.id, { storeSettings: settings });
    },
  );

  it.skipIf(retired)(
    'keeps ordering open once the plan has ended: Free has the store (OF1.10)',
    async () => {
      await dataSource
        .getRepository(SubscriptionEntity)
        .update({ userId: project.userId }, { status: 'expired' });
      const info = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', host)
        .expect(200);
      expect(info.body.open).toBe(true);
      await dataSource
        .getRepository(SubscriptionEntity)
        .update({ userId: project.userId }, { status: 'active' });
    },
  );

  it.skipIf(retired)(
    "SR0.3: past the account's monthly orders ceiling, checkout stops and asks the buyer to get in touch",
    async () => {
      await dataSource
        .getRepository(SubscriptionEntity)
        .update({ userId: project.userId }, { plan: 'starter' });
      // Starter's 2,000 live orders this month, copied from order 1001 (the forced RLS needs the project's scope).
      const scoped = (sql: string) =>
        dataSource.transaction(async (manager) => {
          await manager.query(
            `SELECT set_config('orngpages.project_id', $1, true), set_config('orngpages.env', 'live', true)`,
            [project.id],
          );
          await manager.query(sql, [project.id]);
        });
      const columns = (
        await dataSource.query<{ name: string }[]>(
          `SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'app_orders'
           AND column_name NOT IN ('id', 'number', 'accessTokenHash', 'createdAt')`,
        )
      )
        .map(({ name }) => `"${name}"`)
        .join(', ');
      await scoped(
        `INSERT INTO app_orders (id, number, "accessTokenHash", "createdAt", ${columns})
         SELECT gen_random_uuid(), 900000 + g, md5(random()::text), now(), ${columns}
           FROM app_orders, generate_series(1, ${ordersCeiling('starter')}) g
          WHERE "projectId" = $1 AND env = 'live' AND number = 1001`,
      );
      try {
        const response = await order(
          [{ productId: shirtId, variantId: shirtLargeId, quantity: 1 }],
          2500,
        ).expect(403);
        expect(response.body.error).toMatchObject({
          code: 'NOT_AVAILABLE',
          message: 'Online ordering is paused right now. Please contact us to place your order.',
        });
      } finally {
        await scoped(`DELETE FROM app_orders WHERE "projectId" = $1 AND number > 900000`);
        await dataSource
          .getRepository(SubscriptionEntity)
          .update({ userId: project.userId }, { plan: 'pro' });
      }
    },
  );

  it('limits orders per visitor', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 7 }, () =>
        order([{ productId: shirtId, variantId: shirtLargeId, quantity: 1 }], 1),
      ),
    );
    expect(attempts.filter((attempt) => attempt.status === 429)).toHaveLength(2);
  });

  // --- DY4.7: card payments through the owner's Stripe ------------------------------------------------------------

  describe('card payments (DY4.7)', () => {
    const KEY = 'rk_test_51Habcdefghijklmnop4f2a'; // gitleaks:allow (a made-up test value)
    // Made-up secrets, joined at runtime so secret scanners don't take them for real ones.
    const WEBHOOK_SECRET = ['whsec', 'testsecret0123456789abcdef'].join('_');
    /** Checkout Sessions the fake Stripe made, by id. */
    const sessions = new Map<string, Record<string, unknown>>();
    const realFetch = globalThis.fetch;
    let payments: CardPaymentsService;

    /** A tiny Stripe: key check, account, sessions (create, read, expire), charges. Only our key works. */
    const fakeStripe = async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      if (url.hostname !== 'api.stripe.com') {
        return realFetch(input, init);
      }
      const auth = new Headers(init?.headers).get('Authorization');
      if (auth !== `Bearer ${KEY}`) {
        return json({ error: { type: 'invalid_request_error', message: 'Invalid API Key' } }, 401);
      }
      const method = init?.method ?? 'GET';
      if (url.pathname === '/v1/checkout/sessions' && method === 'GET') {
        return json({ data: [] });
      }
      if (url.pathname === '/v1/account') {
        return json({ id: 'acct_test', settings: { dashboard: { display_name: 'Ring Shop' } } });
      }
      if (url.pathname === '/v1/checkout/sessions' && method === 'POST') {
        const form = new URLSearchParams(init?.body as string);
        let total = 0;
        for (let index = 0; form.has(`line_items[${index}][quantity]`); index += 1) {
          total +=
            Number(form.get(`line_items[${index}][quantity]`)) *
            Number(form.get(`line_items[${index}][price_data][unit_amount]`));
        }
        const id = `cs_test_${sessions.size + 1}`;
        const session = {
          id,
          object: 'checkout.session',
          url: `https://checkout.stripe.com/c/pay/${id}`,
          status: 'open',
          payment_status: 'unpaid',
          amount_total: total,
          currency: form.get('line_items[0][price_data][currency]'),
          livemode: false,
          metadata: {
            projectId: form.get('metadata[projectId]'),
            orderId: form.get('metadata[orderId]'),
          },
          payment_intent: null,
          client_reference_id: form.get('client_reference_id'),
        };
        sessions.set(id, session);
        return json(session);
      }
      const read = /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(url.pathname);
      if (read) {
        const session = sessions.get(read[1]!);
        if (!session) {
          return json({ error: { type: 'invalid_request_error' } }, 404);
        }
        if (read[2] && session.status === 'open') {
          session.status = 'expired';
        }
        return json(session);
      }
      return json({ error: { type: 'invalid_request_error' } }, 404);
    };

    const webhook = (payload: string, signature: string, projectId = project.id) =>
      request(site.getHttpServer())
        .post(`/_api/v1/store/stripe/${projectId}`)
        .set('Host', host)
        .set('Content-Type', 'application/json')
        .set('Stripe-Signature', signature)
        .send(payload);
    const orderRow = (id: string) =>
      dataSource.getRepository(AppOrderEntity).findOneByOrFail({ id });
    const cardOrder = async (quantity: number) => {
      const response = await order(
        [{ productId: shirtId, variantId: shirtMediumId, quantity }],
        2000 * quantity,
        { payment: 'CARD' },
      ).expect(200);
      expect(response.body.status).toBe('redirect');
      const sessionId = (response.body.url as string).split('/').at(-1)!;
      return {
        sessionId,
        orderId: (sessions.get(sessionId)!.metadata as { orderId: string }).orderId,
      };
    };

    beforeAll(async () => {
      payments = testApp.app.get(CardPaymentsService);
      vi.spyOn(globalThis, 'fetch').mockImplementation(fakeStripe);
      project = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
      await payments.connect(project, project.userId, KEY);
      await payments.setWebhookSecret(project, project.userId, WEBHOOK_SECRET);
      const overview = await owner.overview(project);
      await owner.updateSettings(project, project.userId, {
        settings: { ...overview.settings, card: { enabled: true } },
      });
      project = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    });

    afterAll(() => {
      vi.restoreAllMocks();
    });

    it.skipIf(retired)(
      'stores the key encrypted and no route or status ever returns it',
      async () => {
        const status = payments.status(project);
        expect(status).toMatchObject({
          connected: true,
          testMode: true,
          webhook: 'manual',
          accountName: 'Ring Shop',
        });
        expect(status.keyHint).toBe('rk_test_••••4f2a');
        // STORE-LEGAL-REVIEW §3: we never create a webhook in the owner's Stripe with their key; they add it.
        const calls = vi.mocked(globalThis.fetch).mock.calls.map(([input, init]) => ({
          url: String(input instanceof Request ? input.url : input),
          method: init?.method ?? 'GET',
        }));
        expect(
          calls.filter(
            (call) => call.url.includes('/v1/webhook_endpoints') && call.method === 'POST',
          ),
        ).toEqual([]);
        const info = await request(site.getHttpServer())
          .get('/_api/v1/store')
          .set('Host', host)
          .expect(200);
        expect(info.body).toMatchObject({ testMode: true });
        expect(info.body.payments.map((option: { choice: string }) => option.choice)).toEqual([
          'CARD',
          'CASH',
        ]);
        const overview = await owner.overview(project);
        for (const text of [
          JSON.stringify(status),
          JSON.stringify(info.body),
          JSON.stringify(overview),
        ]) {
          expect(text).not.toContain(KEY);
          expect(text).not.toContain(WEBHOOK_SECRET);
        }
        const stored = await dataSource
          .getRepository(SiteSecretEntity)
          .findBy({ projectId: project.id });
        expect(stored.map((row) => row.name).toSorted()).toEqual([
          'stripe_key',
          'stripe_webhook_secret',
        ]);
        for (const row of stored) {
          expect(row.ciphertext.toString('utf8')).not.toContain('rk_test');
        }
        const events = await dataSource
          .getRepository(SiteSecretEventEntity)
          .findBy({ projectId: project.id });
        expect(events.map((row) => row.action)).toContain('ADD');
        // The app role (the internet-facing process) can't read secrets at all.
        await expect(
          testApp.app
            .get(AppDbService)
            .withAppScope(project.id, 'live', (scope) =>
              scope.manager.query('SELECT 1 FROM site_secrets'),
            ),
        ).rejects.toThrow(/permission denied/);
      },
    );

    it.skipIf(retired)(
      'holds stock for a card order, hides it from the owner, and marks it paid only from Stripe',
      async () => {
        const before = await stockOf(shirtMediumId);
        const { sessionId, orderId } = await cardOrder(2);
        expect(await stockOf(shirtMediumId)).toBe(before - 2);
        expect((await orderRow(orderId)).paymentStatus).toBe('PENDING');
        expect((await owner.list(project, {})).items.some((item) => item.id === orderId)).toBe(
          false,
        );

        // Forged: wrong signature; no secret's signature; a real-looking event but not paid at Stripe yet.
        const completed = event(
          'checkout.session.completed',
          { id: sessionId, object: 'checkout.session', metadata: { projectId: project.id } },
          'evt_paid',
        );
        await webhook(completed, `t=${now()},v1=${'0'.repeat(64)}`).expect(400);
        await webhook(completed, signStripePayload(completed, 'whsec_someoneelse', now())).expect(
          400,
        );
        // Replayed long after it was signed.
        await webhook(completed, signStripePayload(completed, WEBHOOK_SECRET, now() - 600)).expect(
          400,
        );
        // Signed, but Stripe (re-fetched) says it isn't paid: the event body is never believed.
        await webhook(completed, signStripePayload(completed, WEBHOOK_SECRET, now())).expect(200);
        expect((await orderRow(orderId)).paymentStatus).toBe('PENDING');

        sessions.get(sessionId)!.status = 'complete';
        sessions.get(sessionId)!.payment_status = 'paid';
        sessions.get(sessionId)!.payment_intent = 'pi_test_1';
        const paid = event(
          'checkout.session.completed',
          { id: sessionId, object: 'checkout.session', metadata: { projectId: project.id } },
          'evt_paid_2',
        );
        await webhook(paid, signStripePayload(paid, WEBHOOK_SECRET, now())).expect(200);
        const row = await orderRow(orderId);
        expect(row).toMatchObject({ paymentStatus: 'PAID', status: 'NEW', paymentLivemode: false });
        expect(row.confirmedAt).not.toBeNull();
        expect((await owner.get(project, orderId)).testMode).toBe(true);

        // The same event again changes nothing and is recorded once.
        await webhook(paid, signStripePayload(paid, WEBHOOK_SECRET, now())).expect(200);
        expect(
          await dataSource.getRepository(AppPaymentEventEntity).countBy({ eventId: 'evt_paid_2' }),
        ).toBe(1);
        expect(await stockOf(shirtMediumId)).toBe(before - 2);
      },
    );

    it("refuses a webhook about another site, and another site's path on this host", async () => {
      const other = await projectFactory(dataSource)({ userId: project.userId });
      const foreign = event('checkout.session.completed', {
        id: 'cs_x',
        object: 'checkout.session',
        metadata: { projectId: other.id },
      });
      const refused = await webhook(foreign, signStripePayload(foreign, WEBHOOK_SECRET, now()));
      expect(refused.status).toBe(400);
      const wrongPath = await webhook(
        foreign,
        signStripePayload(foreign, WEBHOOK_SECRET, now()),
        other.id,
      );
      expect(wrongPath.status).toBe(404);
    });

    it.skipIf(retired)(
      'returns the stock when the payment expires (webhook missed, found by the sweep)',
      async () => {
        const before = await stockOf(shirtMediumId);
        const { orderId } = await cardOrder(1);
        expect(await stockOf(shirtMediumId)).toBe(before - 1);
        await dataSource
          .getRepository(AppOrderEntity)
          .update(orderId, { reservedUntil: new Date(Date.now() - 60_000) });
        expect(await payments.sweepReservations()).toBe(1);
        expect(await orderRow(orderId)).toMatchObject({
          paymentStatus: 'EXPIRED',
          status: 'CANCELLED',
        });
        expect(await stockOf(shirtMediumId)).toBe(before);
      },
    );

    it.skipIf(retired)(
      'releases the stock at once when the buyer comes back without paying',
      async () => {
        const before = await stockOf(shirtMediumId);
        const { orderId } = await cardOrder(1);
        const token = orderToken(
          orderId,
          testApp.app.get(AppConfigService).get('store').STORE_LINK_SECRET,
        );
        await post(`/_api/v1/store/orders/${orderId}/release`, { token: 'wrong' }).expect(404);
        await post(`/_api/v1/store/orders/${orderId}/release`, { token }).expect(200);
        expect((await orderRow(orderId)).paymentStatus).toBe('EXPIRED');
        expect(await stockOf(shirtMediumId)).toBe(before);
      },
    );

    it.skipIf(retired)('removing Stripe deletes the keys and turns card payments off', async () => {
      await payments.disconnect(project, project.userId);
      expect(
        await dataSource.getRepository(SiteSecretEntity).countBy({ projectId: project.id }),
      ).toBe(0);
      const info = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', host)
        .expect(200);
      expect(info.body.payments.map((option: { choice: string }) => option.choice)).toEqual([
        'CASH',
      ]);
      await order([{ productId: shirtId, variantId: shirtMediumId, quantity: 1 }], 2000, {
        payment: 'CARD',
      }).expect(422);
    });
  });
  it("Cloud, Database lists orders as a table: added by hand, status and paid changed by the store's rules", async () => {
    const table = testApp.app.get(OrdersTableService);
    const meta = { source: 'OWNER' as const, userId: project.userId };
    const [candle] = (
      await records.create(
        project.id,
        project.userId,
        'products',
        [{ name: 'Candle', price: 1500, stock: 3 }],
        meta,
      )
    ).records;
    const summary = await table.summary(project.id, await records.schema(project.id), 'live');
    expect(summary).toMatchObject({ name: 'orders', label: 'Orders', removable: false });
    expect(summary?.fields.product).toMatchObject({ to: 'products', createOnly: true });

    const added = await table.create(
      project,
      {
        product: candle!.id,
        quantity: 2,
        customerName: 'Phone order',
        payment: 'Cash',
        fulfilment: 'Pickup',
      },
      'live',
    );
    expect(added.records[0]).toMatchObject({
      items: '2 x Candle',
      total: 3000,
      status: 'New',
      paid: false,
      payment: 'Cash',
    });
    expect(await stockOf(candle!.id)).toBe(1);
    const listed = await table.list(project.id, { search: 'Phone order', env: 'live' });
    expect(listed.records.map((row) => row.id)).toEqual([added.records[0]!.id]);

    const changed = await table.update(
      project,
      [
        {
          id: added.records[0]!.id,
          values: { status: 'Ready', paid: true, customerName: 'Ignored' },
        },
      ],
      'live',
    );
    expect(changed.records[0]).toMatchObject({
      status: 'Ready',
      paid: true,
      customerName: 'Phone order',
    });
    await expect(
      table.update(project, [{ id: added.records[0]!.id, values: { status: 'New' } }], 'live'),
    ).rejects.toThrow(/back to New/);

    // A preview order is test data: kept apart from the live ones, and it takes no stock.
    const test = await table.create(
      project,
      { product: candle!.id, quantity: 1, customerName: 'Preview buyer' },
      'preview',
    );
    expect(await stockOf(candle!.id)).toBe(1);
    expect((await table.list(project.id, { env: 'preview' })).records.map((row) => row.id)).toEqual(
      [test.records[0]!.id],
    );
    expect(
      (await table.list(project.id, { search: 'Preview buyer', env: 'live' })).records,
    ).toEqual([]);

    await expect(table.create(project, { quantity: 0 }, 'live')).rejects.toMatchObject({
      response: {
        details: {
          problems: expect.arrayContaining([
            expect.objectContaining({ field: 'product' }),
            expect.objectContaining({ field: 'quantity' }),
            expect.objectContaining({ field: 'customerName' }),
          ]),
        },
      },
    });
  });

  // --- STORE-LEGAL-REVIEW §3: owners connect Stripe through our Stripe App (OAuth); the key is the fallback ---------

  describe('card payments through our Stripe App', () => {
    const PLATFORM_KEY = 'sk_test_platform0123456789'; // gitleaks:allow (a made-up test value)
    const APP_WEBHOOK_SECRET = ['whsec', 'appsecret0123456789abcdef'].join('_'); // made up, joined for scanners
    const sessions = new Map<string, Record<string, unknown>>();
    const realFetch = globalThis.fetch;
    /** The fake Stripe's current tokens: the refresh token rolls on every use, as Stripe's does. */
    let generation = 1;
    let refreshes = 0;
    let payments: CardPaymentsService;
    /** Card orders this block leaves unpaid, released at the end so their stock comes back. */
    const unpaid: string[] = [];

    const fakeStripe = async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      if (url.hostname !== 'api.stripe.com') {
        return realFetch(input, init);
      }
      const auth = new Headers(init?.headers).get('Authorization');
      const method = init?.method ?? 'GET';
      const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
      if (url.pathname === '/v1/oauth/token') {
        if (auth !== `Bearer ${PLATFORM_KEY}`) {
          return json({ error: { type: 'invalid_request_error' } }, 401);
        }
        const good =
          form.get('grant_type') === 'authorization_code'
            ? form.get('code') === 'ac_good'
            : form.get('refresh_token') === `rt_${generation}`;
        if (!good) {
          return json({ error: 'invalid_grant' }, 400);
        }
        if (form.get('grant_type') === 'refresh_token') {
          refreshes += 1;
          generation += 1;
        }
        return json({
          access_token: `at_${generation}`,
          refresh_token: `rt_${generation}`,
          stripe_user_id: 'acct_app',
          livemode: false,
          token_type: 'bearer',
        });
      }
      if (auth !== `Bearer at_${generation}`) {
        return json({ error: { type: 'invalid_request_error', message: 'Expired token' } }, 401);
      }
      if (url.pathname === '/v1/account') {
        return json({ id: 'acct_app', settings: { dashboard: { display_name: 'Ring Shop App' } } });
      }
      if (url.pathname === '/v1/checkout/sessions' && method === 'POST') {
        let total = 0;
        for (let index = 0; form.has(`line_items[${index}][quantity]`); index += 1) {
          total +=
            Number(form.get(`line_items[${index}][quantity]`)) *
            Number(form.get(`line_items[${index}][price_data][unit_amount]`));
        }
        const id = `cs_app_${sessions.size + 1}`;
        const session = {
          id,
          object: 'checkout.session',
          url: `https://checkout.stripe.com/c/pay/${id}`,
          status: 'open',
          payment_status: 'unpaid',
          amount_total: total,
          currency: form.get('line_items[0][price_data][currency]'),
          livemode: false,
          metadata: {
            projectId: form.get('metadata[projectId]'),
            orderId: form.get('metadata[orderId]'),
          },
          payment_intent: null,
        };
        sessions.set(id, session);
        return json(session);
      }
      const read = /^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/.exec(url.pathname);
      if (read) {
        const session = sessions.get(read[1]!);
        return session ? json(session) : json({ error: { type: 'invalid_request_error' } }, 404);
      }
      return json({ error: { type: 'invalid_request_error' } }, 404);
    };

    const appWebhook = (payload: string, signature: string) =>
      request(testApp.app.getHttpServer())
        .post('/api/v1/stripe-app/webhook')
        .set('Content-Type', 'application/json')
        .set('Stripe-Signature', signature)
        .send(payload);
    const cardOrder = async () => {
      const response = await order(
        [{ productId: shirtId, variantId: shirtMediumId, quantity: 1 }],
        2000,
        {
          payment: 'CARD',
        },
      ).expect(200);
      expect(response.body.status).toBe('redirect');
      const sessionId = (response.body.url as string).split('/').at(-1)!;
      return {
        sessionId,
        orderId: (sessions.get(sessionId)!.metadata as { orderId: string }).orderId,
      };
    };

    beforeAll(() => {
      payments = testApp.app.get(CardPaymentsService);
      Object.assign((payments as unknown as { config: AppConfigService }).config.get('stripeApp'), {
        STRIPE_APP_CLIENT_ID: 'ca_test_app',
        STRIPE_APP_SECRET_KEY: PLATFORM_KEY,
        STRIPE_APP_WEBHOOK_SECRET: APP_WEBHOOK_SECRET,
      });
      vi.spyOn(globalThis, 'fetch').mockImplementation(fakeStripe);
    });

    afterAll(() => {
      vi.restoreAllMocks();
      Object.assign((payments as unknown as { config: AppConfigService }).config.get('stripeApp'), {
        STRIPE_APP_CLIENT_ID: undefined,
        STRIPE_APP_SECRET_KEY: undefined,
        STRIPE_APP_WEBHOOK_SECRET: undefined,
      });
    });

    it('connects through Stripe, replacing the pasted key, and never shows a token', async () => {
      project = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
      expect(payments.status(project)).toMatchObject({ appAvailable: true });
      const { url } = payments.appInstallUrl(project, project.userId);
      const link = new URL(url);
      expect(link.searchParams.get('client_id')).toBe('ca_test_app');
      expect(link.searchParams.get('redirect_uri')).toMatch(/\/api\/v1\/stripe-app\/callback$/);
      const state = link.searchParams.get('state')!;

      // A changed state, or a code Stripe didn't give: back to the projects, nothing saved.
      const forged = await request(testApp.app.getHttpServer())
        .get(`/api/v1/stripe-app/callback?code=ac_good&state=${encodeURIComponent(`${state}x`)}`)
        .expect(303);
      expect(forged.headers.location).toMatch(/\/projects$/);
      const refused = await request(testApp.app.getHttpServer())
        .get(`/api/v1/stripe-app/callback?code=ac_bad&state=${encodeURIComponent(state)}`)
        .expect(303);
      expect(refused.headers.location).toContain(
        `/projects/${project.id}/store/settings?stripe=failed`,
      );

      const done = await request(testApp.app.getHttpServer())
        .get(`/api/v1/stripe-app/callback?code=ac_good&state=${encodeURIComponent(state)}`)
        .expect(303);
      expect(done.headers.location).toContain(
        `/projects/${project.id}/store/settings?stripe=connected`,
      );
      project = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
      const status = payments.status(project);
      expect(status).toMatchObject({
        connected: true,
        method: 'app',
        accountName: 'Ring Shop App',
        testMode: true,
        webhook: 'auto',
        webhookUrl: null,
      });
      expect(JSON.stringify(status)).not.toMatch(/at_|rt_/);
      const stored = await dataSource
        .getRepository(SiteSecretEntity)
        .findBy({ projectId: project.id });
      expect(stored.map((row) => row.name).toSorted()).toEqual([
        'stripe_access_token',
        'stripe_refresh_token',
      ]); // Card payments are the owner's switch in Store settings, as with a key.
      const overview = await owner.overview(project);
      await owner.updateSettings(project, project.userId, {
        settings: { ...overview.settings, card: { enabled: true } },
      });
    });

    it.skipIf(retired)(
      'pays through the app: checkout with the access token, renewed once when it runs out, paid from our webhook',
      async () => {
        const first = await cardOrder();
        unpaid.push(first.orderId);
        expect(sessions.has(first.sessionId)).toBe(true);
        expect(refreshes).toBe(0);

        // The hour is up: two checkouts at once renew the token once (the refresh token rolls, so twice would fail).
        await dataSource.query(
          `UPDATE projects SET "cardPayments" = jsonb_set("cardPayments", '{accessExpiresAt}', to_jsonb($2::text)) WHERE id = $1`,
          [project.id, new Date(Date.now() - 60_000).toISOString()],
        );
        const [a, b] = await Promise.all([cardOrder(), cardOrder()]);
        expect(refreshes).toBe(1);
        expect(a.sessionId).not.toBe(b.sessionId);
        unpaid.push(b.orderId);

        // Signed by someone else: refused. Paid at Stripe and signed by our app's webhook: the order is paid.
        sessions.get(a.sessionId)!.status = 'complete';
        sessions.get(a.sessionId)!.payment_status = 'paid';
        sessions.get(a.sessionId)!.payment_intent = 'pi_app_1';
        const paid = appEvent('checkout.session.completed', {
          id: a.sessionId,
          object: 'checkout.session',
          metadata: { projectId: project.id },
        });
        await appWebhook(paid, signStripePayload(paid, 'whsec_someoneelse', now())).expect(400);
        await appWebhook(paid, signStripePayload(paid, APP_WEBHOOK_SECRET, now())).expect(200);
        expect(
          (await dataSource.getRepository(AppOrderEntity).findOneByOrFail({ id: a.orderId }))
            .paymentStatus,
        ).toBe('PAID');

        // The owner's other checkouts on the same account (another tool's) are acknowledged and left alone.
        const theirs = appEvent('checkout.session.completed', {
          id: 'cs_elsewhere',
          object: 'checkout.session',
        });
        const ignored = await appWebhook(
          theirs,
          signStripePayload(theirs, APP_WEBHOOK_SECRET, now()),
        ).expect(200);
        expect(ignored.body).toEqual({ received: true });
      },
    );

    it('turns card payments off when the owner removes our app in Stripe', async () => {
      const removed = appEvent('account.application.deauthorized', {
        id: 'ca_test_app',
        object: 'application',
      });
      await appWebhook(removed, signStripePayload(removed, APP_WEBHOOK_SECRET, now())).expect(200);
      project = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
      expect(project.cardPayments).toBeNull();
      expect(
        await dataSource.getRepository(SiteSecretEntity).countBy({ projectId: project.id }),
      ).toBe(0);
      const info = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', host)
        .expect(200);
      expect(info.body.payments.map((option: { choice: string }) => option.choice)).not.toContain(
        'CARD',
      );
      // The unpaid card orders give their stock back, as when their payment runs out.
      for (const orderId of unpaid) {
        // eslint-disable-next-line no-await-in-loop -- a few orders
        await payments.expireOrder(project.id, orderId, 'payment_expired');
      }
    });
  });

  it.skipIf(retired)(
    'PQ2.5: a buyer in the preview places a test order: kept apart, no stock, no card',
    async () => {
      const config = testApp.app.get(AppConfigService);
      const previewHost = new URL(previewUrlFor(config, { id: project.id, previewEpoch: 0 }).url)
        .host;
      const info = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', previewHost);
      expect(info.status).toBe(200);
      expect(info.body.payments.map((option: { choice: string }) => option.choice)).not.toContain(
        'CARD',
      );
      const before = await stockOf(shirtMediumId);
      const placed = await order(
        [{ productId: shirtId, variantId: shirtMediumId, quantity: 1 }],
        2000,
        {},
        previewHost,
      );
      expect(placed.status).toBe(200);
      expect(placed.body).toMatchObject({ status: 'placed', number: expect.any(Number) });
      expect(await stockOf(shirtMediumId)).toBe(before);
      const preview = await owner.list(project, { env: 'preview' });
      expect(preview.items.map((item) => item.customerName)).toContain('Sam Buyer');
      const live = await owner.list(project, { search: '1001', env: 'live' });
      expect(live.items.every((item) => item.id !== preview.items[0]!.id)).toBe(true);
      const forged = await request(site.getHttpServer())
        .get('/_api/v1/store')
        .set('Host', `x${previewHost}`);
      expect(forged.status).toBe(404);
    },
  );

  it('SX1: the store is retired: it takes no orders and nobody can turn it on', async () => {
    const capabilities = testApp.app.get(ProjectCapabilitiesService);
    expect(await capabilities.available(project.userId)).not.toContain('store');
    await expect(capabilities.enable(project.id, project.userId, ['store'])).rejects.toMatchObject({
      response: {
        code: 'CAPABILITY_UNAVAILABLE',
        message: expect.stringMatching(/isn't offered any more/),
      },
    });
    // A store made before takes no orders: checkout is closed and an order is refused.
    const info = await request(site.getHttpServer())
      .get('/_api/v1/store')
      .set('Host', host)
      .expect(200);
    expect(info.body.open).toBe(false);
    const refused = await order([{ productId: ringId, quantity: 1 }], 1200);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await stockOf(ringId)).toBeGreaterThan(0);
  });

  it('paginates matching confirmed orders and preserves cursor pagination', async () => {
    const repository = dataSource.getRepository(AppOrderEntity);
    await repository.save(
      Array.from({ length: 10 }, (_, index) =>
        repository.create({
          projectId: project.id,
          env: 'live',
          number: 20000 + index,
          status: index % 2 ? 'READY' : 'NEW',
          paymentStatus: 'UNPAID',
          paymentMethod: 'PAY_LATER',
          currency: 'USD',
          subtotal: 100,
          total: 100,
          fulfilment: 'PICKUP',
          customerName: `Pagination customer ${index}`,
          customerEmail: 'pagination@example.com',
          accessTokenHash: 'pagination-test',
          confirmedAt: index === 9 ? null : new Date(),
          createdAt: new Date(Date.now() + index * 1000),
        }),
      ),
    );
    const first = await owner.list(project, { search: 'Pagination customer', limit: 3, offset: 0 });
    const second = await owner.list(project, {
      search: 'Pagination customer',
      limit: 3,
      offset: 3,
    });
    expect(first.total).toBe(9);
    expect(second.total).toBe(9);
    expect(first.items).toHaveLength(3);
    expect(second.items).toHaveLength(3);
    expect(second.items.every((item) => !first.items.some((entry) => entry.id === item.id))).toBe(
      true,
    );
    const ready = await owner.list(project, {
      search: 'Pagination customer',
      status: 'READY',
      limit: 2,
      offset: 2,
    });
    expect(ready.total).toBe(4);
    expect(ready.items).toHaveLength(2);
    const next = await owner.list(project, {
      search: 'Pagination customer',
      limit: 3,
      cursor: first.nextCursor!,
    });
    expect(next.items.map((item) => item.id)).toEqual(second.items.map((item) => item.id));
  });
});
