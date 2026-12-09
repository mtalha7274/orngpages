import { type CardStatus, DEFAULT_STORE_SETTINGS } from '@repo/shared/app';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { type DataSource, Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import {
  AppOrderEntity,
  AppOrderLineEntity,
  type CardConnection,
  ProjectEntity,
} from '../../database/entities';
import { captureException } from '../../observability/sentry';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { SiteSecretsService } from '../../secrets/site-secrets.service';
import { AppDbService, type AppScope } from '../app-db.service';
import {
  type OrderJob,
  orderPath,
  orderToken,
  parseStoreSettings,
  returnStock,
  type StockChangedJob,
  StockShortError,
  STORE_JOBS,
  takeStock,
} from '../store/store-core';
import type {
  CheckoutJob,
  CheckoutResult,
  ReleaseJob,
  WebhookJob,
  WebhookResult,
} from './payment-jobs';
import {
  ACCESS_TOKEN_MS,
  exchangeCode,
  installUrl,
  readState,
  REFRESH_EARLY_MS,
  refreshTokens,
  signState,
  STRIPE_APP_CALLBACK_PATH,
  type StripeAppConfig,
} from './stripe-app';
import {
  type StripeCharge,
  type StripeCheckoutSession,
  StripeError,
  type StripeEvent,
  stripeRequest,
  verifyStripeSignature,
} from './stripe-client';

/** Stripe's minimum for `expires_at` is 30 minutes; the stock hold (`CARD_RESERVE_MINUTES`) outlasts it. */
const SESSION_MINUTES = 31;
const SWEEP_BATCH = 200;
/** A card order whose session can't be checked (Stripe down, key removed) is released after this anyway. */
const SWEEP_GIVE_UP_MS = 24 * 60 * 60_000;
const JOB_OPTIONS = {
  attempts: 5,
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 60 * 60 },
};

function cardError(message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ code: 'STRIPE_KEY_REJECTED', message });
}

/** Events Stripe sends our app's webhook when an owner removes the app from their Stripe. */
const APP_REMOVED_EVENTS = new Set([
  'account.application.deauthorized',
  'apps.install.deleted',
  'app.install.deleted',
]);

/** The Stripe connection's own secrets (a key and its webhook, or the app's tokens). */
const STRIPE_SECRETS = [
  'stripe_key',
  'stripe_webhook_secret',
  'stripe_refresh_token',
  'stripe_access_token',
] as const;

/** An app access token that won't lapse in the next few minutes. */
const fresh = (expires: string | null | undefined) =>
  expires !== null && expires !== undefined && Date.parse(expires) - Date.now() > REFRESH_EARLY_MS;

/** An event on our app's webhook: the same as an owner's, plus the account it happened on. */
type AppEvent = StripeEvent & { account?: string };

/**
 * DYNAMIC-SITES-PLAN §19.2, DY4.3–DY4.6: card payments through the owner's own Stripe. The owner side (connect,
 * webhook secret, remove) runs in the api; checkouts, webhooks and the expiry sweep run in the worker. Money goes
 * straight to the owner: we create Checkout Sessions with our own line items (from the order, never the browser), and
 * believe a payment only after re-fetching it from Stripe with the owner's key.
 */
@Injectable()
export class CardPaymentsService {
  private readonly logger = new Logger(CardPaymentsService.name);

  constructor(
    private readonly secrets: SiteSecretsService,
    private readonly db: AppDbService,
    private readonly config: AppConfigService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectQueue(QUEUE_NAMES.store) private readonly storeQueue: Queue,
  ) {}

  // --- The owner's side (api) -----------------------------------------------------------------------------------

  /** Where Stripe sends this site's payment events (the platform host: it never changes with a custom domain). */
  webhookUrl(project: Pick<ProjectEntity, 'id' | 'slug'>): string {
    const { APP_URL, ROOT_DOMAIN } = this.config.get('core');
    return `${new URL(APP_URL).protocol}//${project.slug}.${ROOT_DOMAIN}/_api/v1/store/stripe/${project.id}`;
  }

  /** STORE-LEGAL-REVIEW §3: our Stripe App, when it's set up on this server (`.site-secrets.<env>`). */
  appConfig(): StripeAppConfig | null {
    const {
      STRIPE_APP_CLIENT_ID,
      STRIPE_APP_SECRET_KEY,
      STRIPE_APP_WEBHOOK_SECRET,
      STRIPE_APP_AUTHORIZE_URL,
    } = this.config.get('stripeApp');
    return STRIPE_APP_CLIENT_ID && STRIPE_APP_SECRET_KEY && STRIPE_APP_WEBHOOK_SECRET
      ? {
          clientId: STRIPE_APP_CLIENT_ID,
          secretKey: STRIPE_APP_SECRET_KEY,
          webhookSecret: STRIPE_APP_WEBHOOK_SECRET,
          authorizeUrl: STRIPE_APP_AUTHORIZE_URL,
        }
      : null;
  }

  status(project: Pick<ProjectEntity, 'id' | 'slug' | 'cardPayments'>): CardStatus {
    const connection = project.cardPayments;
    const app = connection?.method === 'app';
    return {
      available: this.secrets.available,
      appAvailable: this.secrets.available && this.appConfig() !== null,
      connected: connection !== null,
      method: connection ? (connection.method ?? 'key') : null,
      keyHint: connection?.keyHint ?? null,
      testMode: connection ? !connection.livemode : false,
      accountName: connection?.accountName ?? null,
      accountId: connection?.accountId ?? null,
      webhook: app ? 'auto' : (connection?.webhook ?? 'missing'),
      webhookUrl: app ? null : this.webhookUrl(project),
      connectedAt: connection?.connectedAt ?? null,
    };
  }

  /**
   * DY4.3–DY4.4: checks the restricted key against Stripe and stores it encrypted. Replacing a key goes through here
   * too. The key is never logged or returned. STORE-LEGAL-REVIEW §3 (you, 2026-10-24): we no longer create the webhook
   * in the owner's Stripe with their key (Stripe asks plugins to clear that with it first); the owner adds it and
   * pastes its signing secret. A webhook from before (ours or theirs) keeps working while the account stays the same.
   */
  async connect(project: ProjectEntity, userId: string, key: string): Promise<CardStatus> {
    this.secrets.assertAvailable();
    const livemode = key.startsWith('rk_live_');
    try {
      await stripeRequest(key, 'GET', '/v1/checkout/sessions', { limit: 1 });
    } catch (error) {
      if (error instanceof StripeError && error.invalidKey) {
        throw cardError(
          "Stripe didn't accept that key. Copy it again from Stripe → Developers → API keys.",
        );
      }
      if (error instanceof StripeError && error.missingPermission) {
        throw cardError(
          'That key can’t create checkouts. Give it "Checkout Sessions: Write" and try again.',
        );
      }
      throw cardError("We couldn't reach Stripe to check the key. Try again in a minute.");
    }
    const account = await stripeRequest<{
      id: string;
      business_profile?: { name?: string | null } | null;
      settings?: { dashboard?: { display_name?: string | null } | null } | null;
    }>(key, 'GET', '/v1/account').catch(() => null);

    const previous = project.cardPayments;
    const sameAccount = previous !== null && previous.accountId === (account?.id ?? null);
    const keepWebhook = sameAccount && previous.method !== 'app' && previous.webhook !== 'missing';
    // Another account: an endpoint we made before goes from the old one (best effort; it's ours to tidy up).
    if (!keepWebhook && previous?.webhookEndpointId && previous.method !== 'app') {
      const oldKey = await this.secrets.get(project.id, 'stripe_key');
      if (oldKey) {
        await stripeRequest(
          oldKey,
          'DELETE',
          `/v1/webhook_endpoints/${previous.webhookEndpointId}`,
        ).catch(() => undefined);
      }
    }

    const connection: CardConnection = {
      method: 'key',
      accountId: account?.id ?? null,
      accountName:
        account?.settings?.dashboard?.display_name ?? account?.business_profile?.name ?? null,
      livemode,
      keyHint: '',
      webhookEndpointId: keepWebhook ? previous.webhookEndpointId : null,
      webhook: keepWebhook ? previous.webhook : 'missing',
      connectedAt: new Date().toISOString(),
    };
    const actor = `owner:${userId}`;
    await this.dataSource.transaction(async (manager) => {
      connection.keyHint = await this.secrets.set(project.id, 'stripe_key', key, actor, manager);
      await this.secrets.delete(
        project.id,
        ['stripe_refresh_token', 'stripe_access_token'],
        actor,
        manager,
      );
      if (!keepWebhook) {
        await this.secrets.delete(project.id, ['stripe_webhook_secret'], actor, manager);
      }
      await manager.getRepository(ProjectEntity).update(project.id, { cardPayments: connection });
    });
    project.cardPayments = connection;
    this.logger.log(
      `card.connected project=${project.id} live=${livemode} webhook=${connection.webhook}`,
    );
    return this.status(project);
  }

  /** DY4.4 manual fallback: the signing secret of an endpoint the owner added in their Stripe. */
  async setWebhookSecret(
    project: ProjectEntity,
    userId: string,
    secret: string,
  ): Promise<CardStatus> {
    const connection = project.cardPayments;
    if (!connection) {
      throw cardError('Connect Stripe first.');
    }
    const next: CardConnection = { ...connection, webhook: 'manual', webhookEndpointId: null };
    await this.dataSource.transaction(async (manager) => {
      await this.secrets.set(
        project.id,
        'stripe_webhook_secret',
        secret,
        `owner:${userId}`,
        manager,
      );
      await manager.getRepository(ProjectEntity).update(project.id, { cardPayments: next });
    });
    project.cardPayments = next;
    return this.status(project);
  }

  /** DY4.3: Remove. The endpoint we made goes from their Stripe, the keys from ours, and card payments turn off. */
  async disconnect(project: ProjectEntity, userId: string): Promise<CardStatus> {
    const connection = project.cardPayments;
    const key = connection ? await this.secrets.get(project.id, 'stripe_key') : null;
    if (key && connection?.webhookEndpointId) {
      await stripeRequest(
        key,
        'DELETE',
        `/v1/webhook_endpoints/${connection.webhookEndpointId}`,
      ).catch(() => undefined);
    }
    const settings = parseStoreSettings(project.storeSettings ?? DEFAULT_STORE_SETTINGS);
    const storeSettings = { ...settings, card: { enabled: false } };
    await this.dataSource.transaction(async (manager) => {
      await this.secrets.delete(project.id, [...STRIPE_SECRETS], `owner:${userId}`, manager);
      await manager
        .getRepository(ProjectEntity)
        .update(project.id, { cardPayments: null, storeSettings });
    });
    project.cardPayments = null;
    project.storeSettings = storeSettings;
    this.logger.log(`card.disconnected project=${project.id}`);
    return this.status(project);
  }

  // --- Our Stripe App (STORE-LEGAL-REVIEW §3) ------------------------------------------------------------------

  /** Where Stripe sends the owner back after they approve the app (listed in the app's manifest). */
  appCallbackUrl(): string {
    return `${this.config.get('core').API_URL.replace(/\/+$/, '')}${STRIPE_APP_CALLBACK_PATH}`;
  }

  /** The link to Stripe's page where the owner approves our app for this project. */
  appInstallUrl(project: Pick<ProjectEntity, 'id'>, userId: string): { url: string } {
    this.secrets.assertAvailable();
    const app = this.appConfig();
    if (!app) {
      throw cardError(
        'Connecting through Stripe isn’t set up here yet. Paste a restricted key instead.',
      );
    }
    const state = signState(this.config.get('store').STORE_LINK_SECRET, {
      projectId: project.id,
      userId,
    });
    return { url: installUrl(app, this.appCallbackUrl(), state) };
  }

  /**
   * Stripe sent the owner back with a one-time code: swap it for their tokens and keep those encrypted, replacing a
   * pasted key (and the webhook we made with it). The project it's for comes from the signed `state`, never the URL.
   */
  async connectApp(code: string, state: string): Promise<{ projectId: string }> {
    const app = this.appConfig();
    const started = readState(this.config.get('store').STORE_LINK_SECRET, state);
    if (!app || !started) {
      throw cardError('That Stripe link has run out. Start again from Store settings.');
    }
    const project = await this.projects.findOne({ where: { id: started.projectId } });
    if (!project || project.userId !== started.userId) {
      throw cardError('That Stripe link is for another project.');
    }
    this.secrets.assertAvailable();
    const tokens = await exchangeCode(app, code);
    const account = await stripeRequest<{
      business_profile?: { name?: string | null } | null;
      settings?: { dashboard?: { display_name?: string | null } | null } | null;
    }>(tokens.access_token, 'GET', '/v1/account').catch(() => null);

    const previous = project.cardPayments;
    if (previous?.method !== 'app' && previous?.webhookEndpointId) {
      const oldKey = await this.secrets.get(project.id, 'stripe_key');
      if (oldKey) {
        await stripeRequest(
          oldKey,
          'DELETE',
          `/v1/webhook_endpoints/${previous.webhookEndpointId}`,
        ).catch(() => undefined);
      }
    }
    const connection: CardConnection = {
      method: 'app',
      accessExpiresAt: new Date(Date.now() + ACCESS_TOKEN_MS).toISOString(),
      accountId: tokens.stripe_user_id,
      accountName:
        account?.settings?.dashboard?.display_name ?? account?.business_profile?.name ?? null,
      livemode: tokens.livemode,
      keyHint: '',
      webhookEndpointId: null,
      webhook: 'auto',
      connectedAt: new Date().toISOString(),
    };
    const actor = `owner:${started.userId}`;
    await this.dataSource.transaction(async (manager) => {
      await this.secrets.delete(
        project.id,
        ['stripe_key', 'stripe_webhook_secret'],
        actor,
        manager,
      );
      await this.secrets.set(
        project.id,
        'stripe_refresh_token',
        tokens.refresh_token,
        actor,
        manager,
      );
      await this.secrets.set(
        project.id,
        'stripe_access_token',
        tokens.access_token,
        actor,
        manager,
      );
      await manager.getRepository(ProjectEntity).update(project.id, { cardPayments: connection });
    });
    this.logger.log(`card.app_connected project=${project.id} live=${tokens.livemode}`);
    return { projectId: project.id };
  }

  /** The owner removed our app in their Stripe: card payments stop on every project that used that account. */
  private async forgetAccount(accountId: string): Promise<number> {
    const rows = await this.appProjects(accountId);
    for (const { id } of rows) {
      // eslint-disable-next-line no-await-in-loop -- usually one project
      const project = await this.projects.findOne({ where: { id } });
      if (!project) continue;
      const settings = parseStoreSettings(project.storeSettings ?? DEFAULT_STORE_SETTINGS);
      // eslint-disable-next-line no-await-in-loop
      await this.dataSource.transaction(async (manager) => {
        await this.secrets.delete(id, [...STRIPE_SECRETS], 'stripe:app_removed', manager);
        await manager.getRepository(ProjectEntity).update(id, {
          cardPayments: null,
          storeSettings: { ...settings, card: { enabled: false } },
        });
      });
      this.logger.warn(`card.app_removed project=${id}`);
    }
    return rows.length;
  }

  /** The projects connected to this Stripe account through our app. */
  private appProjects(accountId: string): Promise<{ id: string }[]> {
    return this.dataSource.query(
      `SELECT id FROM projects WHERE "cardPayments"->>'method' = 'app' AND "cardPayments"->>'accountId' = $1`,
      [accountId],
    );
  }

  // --- Checkout (worker) ----------------------------------------------------------------------------------------

  /**
   * What authorises a call to the owner's Stripe: their pasted key, or our app's access token for them, renewed when
   * it's about to lapse. Renewing rolls the refresh token, so it happens once at a time per project (a lock), and a
   * second caller uses the token the first one saved.
   */
  private async bearer(projectId: string): Promise<string> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, cardPayments: true },
    });
    const connection = project?.cardPayments;
    if (connection?.method !== 'app') {
      const key = await this.secrets.get(projectId, 'stripe_key');
      if (!key) {
        throw new Error('No Stripe connection for this site');
      }
      return key;
    }
    if (fresh(connection.accessExpiresAt)) {
      const token = await this.secrets.get(projectId, 'stripe_access_token');
      if (token) return token;
    }
    const app = this.appConfig();
    if (!app) {
      throw new Error('The Stripe App is not set up on this server');
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `stripe-app:${projectId}`,
      ]);
      const now = await manager
        .getRepository(ProjectEntity)
        .findOne({ where: { id: projectId }, select: { id: true, cardPayments: true } });
      const current = now?.cardPayments;
      if (current?.method !== 'app') {
        throw new Error('No Stripe connection for this site');
      }
      if (fresh(current.accessExpiresAt)) {
        const token = await this.secrets.get(projectId, 'stripe_access_token');
        if (token) return token;
      }
      const refresh = await this.secrets.get(projectId, 'stripe_refresh_token');
      if (!refresh) {
        throw new Error('No Stripe connection for this site');
      }
      const tokens = await refreshTokens(app, refresh);
      await this.secrets.set(
        projectId,
        'stripe_refresh_token',
        tokens.refresh_token,
        'stripe:renewed',
        manager,
      );
      await this.secrets.set(
        projectId,
        'stripe_access_token',
        tokens.access_token,
        'stripe:renewed',
        manager,
      );
      await manager.getRepository(ProjectEntity).update(projectId, {
        cardPayments: {
          ...current,
          accessExpiresAt: new Date(Date.now() + ACCESS_TOKEN_MS).toISOString(),
        },
      });
      return tokens.access_token;
    });
  }

  /** `bearer`, or null when the site has no working connection (removed since). */
  private bearerOrNull(projectId: string): Promise<string | null> {
    return this.bearer(projectId).catch(() => null);
  }

  private async noteFailure(projectId: string, error: unknown): Promise<void> {
    if (error instanceof StripeError && (error.invalidKey || error.missingPermission)) {
      const project = await this.projects.findOne({
        where: { id: projectId },
        select: { id: true, cardPayments: true },
      });
      await this.secrets.failedUse(
        projectId,
        project?.cardPayments?.method === 'app' ? 'stripe_refresh_token' : 'stripe_key',
        `stripe ${error.status}`,
      );
    }
  }

  /**
   * DY4.5: the Checkout Session for a card order that already holds its stock. Line items, fees and tax come from the
   * order (computed from records); metadata ties the session to this site and order for the webhook's checks.
   */
  async createCheckout({ projectId, orderId, host }: CheckoutJob): Promise<CheckoutResult> {
    const key = await this.bearer(projectId);
    const project = await this.projects.findOneOrFail({
      where: { id: projectId },
      select: { id: true, name: true },
    });
    const { order, lines } = await this.db.withAppScope(projectId, 'live', async (scope) => {
      const found = await scope.manager
        .getRepository(AppOrderEntity)
        .findOneOrFail({ where: { ...scope.where, id: orderId } });
      return {
        order: found,
        lines: await scope.manager
          .getRepository(AppOrderLineEntity)
          .find({ where: { ...scope.where, orderId }, order: { position: 'ASC' } }),
      };
    });
    if (order.paymentMethod !== 'STRIPE' || order.paymentStatus !== 'PENDING') {
      throw new Error(`Order ${orderId} isn't waiting for a card payment`);
    }
    const currency = order.currency.toLowerCase();
    const item = (name: string, amount: number, quantity = 1) => ({
      quantity,
      price_data: { currency, unit_amount: amount, product_data: { name: name.slice(0, 250) } },
    });
    const lineItems = [
      ...lines.map((line) =>
        item(
          line.optionsLabel ? `${line.name} (${line.optionsLabel})` : line.name,
          line.unitPrice,
          line.quantity,
        ),
      ),
      ...(order.shippingFee > 0
        ? [item(order.fulfilment === 'SHIPPING' ? 'Shipping' : 'Delivery', order.shippingFee)]
        : []),
      ...(order.tax > 0 ? [item('Tax', order.tax)] : []),
    ];
    const protocol = new URL(this.config.get('core').APP_URL).protocol;
    const token = orderToken(order.id, this.config.get('store').STORE_LINK_SECRET);
    const base = `${protocol}//${host}`;
    const metadata = { projectId, orderId };
    try {
      const session = await stripeRequest<StripeCheckoutSession>(
        key,
        'POST',
        '/v1/checkout/sessions',
        {
          mode: 'payment',
          line_items: lineItems,
          customer_email: order.customerEmail,
          client_reference_id: orderId,
          metadata,
          payment_intent_data: { metadata, description: `${project.name} order #${order.number}` },
          success_url: `${base}${orderPath(order.id, token)}&paid=1`,
          cancel_url: `${base}/checkout?released=${encodeURIComponent(order.id)}&t=${encodeURIComponent(token)}`,
          expires_at: Math.floor(Date.now() / 1000) + SESSION_MINUTES * 60,
        },
        { idempotencyKey: `checkout-${orderId}` },
      );
      if (!session.url || session.amount_total !== order.total) {
        throw new Error(
          `Checkout session for ${orderId} came back without a URL or with another total`,
        );
      }
      await this.db.withAppScope(projectId, 'live', (scope) =>
        scope.manager
          .getRepository(AppOrderEntity)
          .update({ ...scope.where, id: orderId }, { stripeSessionId: session.id }),
      );
      return { url: session.url };
    } catch (error) {
      await this.noteFailure(projectId, error);
      throw error;
    }
  }

  /** The buyer came back from Stripe without paying: the session is closed and the stock goes back now. */
  async release({ projectId, orderId }: ReleaseJob): Promise<void> {
    const order = await this.db.withAppScope(projectId, 'live', (scope) =>
      scope.manager
        .getRepository(AppOrderEntity)
        .findOne({ where: { ...scope.where, id: orderId } }),
    );
    if (!order || order.paymentMethod !== 'STRIPE' || order.paymentStatus !== 'PENDING') {
      return;
    }
    if (order.stripeSessionId) {
      const key = await this.bearerOrNull(projectId);
      const session = key
        ? await stripeRequest<StripeCheckoutSession>(
            key,
            'POST',
            `/v1/checkout/sessions/${order.stripeSessionId}/expire`,
          ).catch(() => null)
        : null;
      // Paid in the meantime (another tab): the webhook or the sweep records it; nothing to release.
      if (session?.status === 'complete') {
        return;
      }
    }
    await this.expireOrder(projectId, orderId, 'payment_released');
  }

  // --- Webhooks (worker) ----------------------------------------------------------------------------------------

  /**
   * DY4.6: a webhook from the owner's Stripe. Signed with this site's endpoint secret (raw body, 5-minute tolerance),
   * about this site (metadata), re-fetched from Stripe with the owner's key (the event body is never believed), and
   * applied once (`app_payment_events`, in the same transaction as the order change).
   */
  async handleWebhook({ projectId, payload, signature }: WebhookJob): Promise<WebhookResult> {
    const secret = await this.secrets.get(projectId, 'stripe_webhook_secret');
    if (!secret) {
      return { status: 400, reason: 'no_webhook_secret' };
    }
    const verdict = verifyStripeSignature(payload, signature, secret);
    if (verdict !== 'ok') {
      this.logger.warn(`card.webhook_refused project=${projectId} reason=${verdict}`);
      return { status: 400, reason: verdict };
    }
    let event: StripeEvent;
    try {
      event = JSON.parse(payload) as StripeEvent;
    } catch {
      return { status: 400, reason: 'bad_json' };
    }
    const object = event.data?.object;
    if (!event.id || !object?.id) {
      return { status: 400, reason: 'bad_event' };
    }
    if (object.metadata?.projectId && object.metadata.projectId !== projectId) {
      this.logger.warn(`card.webhook_wrong_site project=${projectId} event=${event.id}`);
      return { status: 400, reason: 'wrong_site' };
    }
    return this.applyEvent(projectId, event);
  }

  /**
   * STORE-LEGAL-REVIEW §3: an event on our Stripe App's one webhook, for any account that installed the app. Signed
   * with our own endpoint's secret; routed by the account and the order's project (metadata); an account's events
   * that aren't one of our orders (their other tools) are acknowledged and left alone.
   */
  async handleAppWebhook({
    payload,
    signature,
  }: Omit<WebhookJob, 'projectId'>): Promise<WebhookResult> {
    const app = this.appConfig();
    if (!app) {
      return { status: 400, reason: 'not_configured' };
    }
    const verdict = verifyStripeSignature(payload, signature, app.webhookSecret);
    if (verdict !== 'ok') {
      this.logger.warn(`card.app_webhook_refused reason=${verdict}`);
      return { status: 400, reason: verdict };
    }
    let event: AppEvent;
    try {
      event = JSON.parse(payload) as AppEvent;
    } catch {
      return { status: 400, reason: 'bad_json' };
    }
    if (!event.id || !event.account) {
      return { status: 200, reason: 'ignored' };
    }
    if (APP_REMOVED_EVENTS.has(event.type)) {
      return { status: 200, reason: `removed:${await this.forgetAccount(event.account)}` };
    }
    const forProject = event.data?.object?.metadata?.projectId;
    // Every event on the account comes here, the owner's other tools' too: a checkout that isn't one of ours is
    // acknowledged and left alone (an error would make Stripe retry it for days).
    if (event.type.startsWith('checkout.session.') && !forProject) {
      return { status: 200, reason: 'not_ours' };
    }
    const projects = (await this.appProjects(event.account)).map((row) => row.id);
    // A session carries its project; a refund doesn't, so each project on the account looks for its order.
    const targets = forProject ? projects.filter((id) => id === forProject) : projects;
    let reason = targets.length === 0 ? 'not_ours' : 'ignored';
    for (const projectId of targets) {
      // eslint-disable-next-line no-await-in-loop -- usually one project per account
      const result = await this.applyEvent(projectId, event);
      if (result.reason !== 'unknown_order' && result.status === 200) {
        reason = result.reason;
      }
    }
    return { status: 200, reason };
  }

  /** A verified event about this project: re-fetched from Stripe with its connection, then applied once. */
  private async applyEvent(projectId: string, event: StripeEvent): Promise<WebhookResult> {
    const object = event.data.object;
    const key = await this.bearerOrNull(projectId);
    if (!key) {
      // Disconnected since: nothing we can check it against.
      return { status: 200, reason: 'not_connected' };
    }
    try {
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
        case 'checkout.session.expired': {
          const session = await stripeRequest<StripeCheckoutSession>(
            key,
            'GET',
            `/v1/checkout/sessions/${encodeURIComponent(object.id)}`,
          );
          if (session.metadata?.projectId !== projectId || !session.metadata.orderId) {
            return { status: 400, reason: 'wrong_site' };
          }
          return { status: 200, reason: await this.applySession(projectId, session, event) };
        }
        case 'charge.refunded': {
          const charge = await stripeRequest<StripeCharge>(
            key,
            'GET',
            `/v1/charges/${encodeURIComponent(object.id)}`,
          );
          return { status: 200, reason: await this.applyRefund(projectId, charge, event) };
        }
        default:
          return { status: 200, reason: 'ignored' };
      }
    } catch (error) {
      await this.noteFailure(projectId, error);
      throw error;
    }
  }

  /** Records the event once; false when it was already handled. Inside the order's transaction. */
  private async firstTime(
    scope: AppScope,
    event: StripeEvent | null,
    orderId: string | null,
  ): Promise<boolean> {
    if (!event) {
      return true;
    }
    const rows = (await scope.manager.query(
      `INSERT INTO app_payment_events (id, "projectId", env, provider, "eventId", type, "orderId")
         VALUES (gen_random_uuid(), $1, $2, 'stripe', $3, $4, $5)
         ON CONFLICT (provider, "eventId") DO NOTHING RETURNING id`,
      [scope.projectId, scope.env, event.id, event.type, orderId],
    )) as { id: string }[];
    return rows.length > 0;
  }

  /** A re-fetched session: paid, or expired. `event` null: found by the sweep. */
  private async applySession(
    projectId: string,
    session: StripeCheckoutSession,
    event: StripeEvent | null,
  ): Promise<string> {
    const orderId = session.metadata!.orderId!;
    const paid = session.status === 'complete' && session.payment_status === 'paid';
    const expired = session.status === 'expired';
    const outcome = await this.db.withAppScope(projectId, 'live', async (scope) => {
      const repo = scope.manager.getRepository(AppOrderEntity);
      const order = await repo.findOne({
        where: { ...scope.where, id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order || order.stripeSessionId !== session.id) {
        return { result: 'unknown_order', paid: false, stock: false };
      }
      if (!(await this.firstTime(scope, event, orderId))) {
        return { result: 'duplicate', paid: false, stock: false };
      }
      if (paid && order.paymentStatus !== 'PAID' && order.paymentStatus !== 'REFUNDED') {
        if (
          session.amount_total !== order.total ||
          session.currency?.toLowerCase() !== order.currency.toLowerCase()
        ) {
          captureException(new Error(`Stripe total mismatch for order ${order.id}`));
          return { result: 'amount_mismatch', paid: false, stock: false };
        }
        let stock = false;
        if (!order.stockTakenAt) {
          // Released (expired) before Stripe said it was paid: take the stock again if it's still there. If it isn't,
          // the order still stands (the buyer paid); the owner sees it and can refund or restock.
          const lines = await scope.manager
            .getRepository(AppOrderLineEntity)
            .find({ where: { ...scope.where, orderId } });
          await scope.manager.query('SAVEPOINT take_stock');
          try {
            stock = await takeStock(
              scope,
              lines.map((line) => ({
                stockRecordId: line.variantId ?? line.productId,
                quantity: line.quantity,
              })),
            );
            await scope.manager.query('RELEASE SAVEPOINT take_stock');
          } catch (error) {
            if (!(error instanceof StockShortError)) {
              throw error;
            }
            await scope.manager.query('ROLLBACK TO SAVEPOINT take_stock');
          }
        }
        const now = new Date();
        await repo.update(
          { ...scope.where, id: orderId },
          {
            paymentStatus: 'PAID',
            paymentLivemode: session.livemode,
            stripePaymentIntentId: session.payment_intent,
            status: order.status === 'CANCELLED' ? 'NEW' : order.status,
            cancelledAt: null,
            cancelReason: null,
            confirmedAt: order.confirmedAt ?? now,
            reservedUntil: null,
            ...(stock ? { stockTakenAt: now } : {}),
          },
        );
        return { result: 'paid', paid: true, stock };
      }
      if (expired && order.paymentStatus === 'PENDING') {
        await this.expireInScope(scope, order, 'payment_expired');
        return { result: 'expired', paid: false, stock: Boolean(order.stockTakenAt) };
      }
      return { result: 'no_change', paid: false, stock: false };
    });
    if (outcome.paid) {
      // The buyer's "received" email and the owner's alert, as for a confirmed pay-later order.
      const job: OrderJob = { projectId, orderId, host: '' };
      await this.storeQueue.add(STORE_JOBS.orderConfirmed, job, JOB_OPTIONS);
      this.logger.log(`card.paid project=${projectId} order=${orderId}`);
    }
    if (outcome.stock) {
      await this.stockChanged(projectId);
    }
    return outcome.result;
  }

  private async applyRefund(
    projectId: string,
    charge: StripeCharge,
    event: StripeEvent,
  ): Promise<string> {
    if (!charge.payment_intent) {
      return 'no_payment_intent';
    }
    return this.db.withAppScope(projectId, 'live', async (scope) => {
      const repo = scope.manager.getRepository(AppOrderEntity);
      const order = await repo.findOne({
        where: { ...scope.where, stripePaymentIntentId: charge.payment_intent! },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        return 'unknown_order';
      }
      if (!(await this.firstTime(scope, event, order.id))) {
        return 'duplicate';
      }
      // Partial refunds stay Paid: the owner handles them in Stripe; only a full refund changes the order.
      if (charge.refunded && order.paymentStatus === 'PAID') {
        await repo.update({ ...scope.where, id: order.id }, { paymentStatus: 'REFUNDED' });
        return 'refunded';
      }
      return 'no_change';
    });
  }

  private async expireInScope(
    scope: AppScope,
    order: AppOrderEntity,
    reason: string,
  ): Promise<void> {
    if (order.stockTakenAt) {
      const lines = await scope.manager
        .getRepository(AppOrderLineEntity)
        .find({ where: { ...scope.where, orderId: order.id } });
      await returnStock(scope, lines);
    }
    await scope.manager.getRepository(AppOrderEntity).update(
      { ...scope.where, id: order.id },
      {
        paymentStatus: 'EXPIRED',
        status: 'CANCELLED',
        cancelReason: reason,
        cancelledAt: new Date(),
        stockTakenAt: null,
        reservedUntil: null,
      },
    );
  }

  /** Closes a card order that was never paid and gives its stock back. */
  async expireOrder(projectId: string, orderId: string, reason: string): Promise<boolean> {
    const stock = await this.db.withAppScope(projectId, 'live', async (scope) => {
      const order = await scope.manager.getRepository(AppOrderEntity).findOne({
        where: { ...scope.where, id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order || order.paymentStatus !== 'PENDING') {
        return null;
      }
      await this.expireInScope(scope, order, reason);
      return Boolean(order.stockTakenAt);
    });
    if (stock) {
      await this.stockChanged(projectId);
    }
    return stock !== null;
  }

  private async stockChanged(projectId: string): Promise<void> {
    const job: StockChangedJob = { projectId };
    await this.storeQueue.add(STORE_JOBS.stockChanged, job, {
      ...JOB_OPTIONS,
      jobId: `stock-changed-${projectId}-${Math.floor(Date.now() / 5_000)}`,
    });
  }

  /**
   * DY4.5: every 5 minutes, card orders whose hold ran out. Each session is asked once more (a missed webhook may
   * have been a payment); open ones are expired at Stripe first, so nobody pays for stock that went back.
   */
  async sweepReservations(): Promise<number> {
    // Across sites on OrngPages' own login; each order is then changed on the app role.
    const rows = (await this.dataSource.query(
      `SELECT id, "projectId", "stripeSessionId", "reservedUntil" FROM app_orders
        WHERE "paymentStatus" = 'PENDING' AND "reservedUntil" < now()
        ORDER BY "reservedUntil" LIMIT ${SWEEP_BATCH}`,
    )) as { id: string; projectId: string; stripeSessionId: string | null; reservedUntil: Date }[];
    let closed = 0;
    for (const row of rows) {
      try {
        // eslint-disable-next-line no-await-in-loop -- a few orders at a time, each against Stripe
        closed += (await this.sweepOne(row)) ? 1 : 0;
      } catch (error) {
        this.logger.warn(
          `card.sweep_failed order=${row.id} ${error instanceof Error ? error.message : ''}`,
        );
      }
    }
    if (closed > 0) {
      this.logger.log(`card.sweep closed=${closed}`);
    }
    return closed;
  }

  private async sweepOne(row: {
    id: string;
    projectId: string;
    stripeSessionId: string | null;
    reservedUntil: Date;
  }): Promise<boolean> {
    const key = row.stripeSessionId ? await this.bearerOrNull(row.projectId) : null;
    if (!key || !row.stripeSessionId) {
      return this.expireOrder(row.projectId, row.id, 'payment_expired');
    }
    try {
      let session = await stripeRequest<StripeCheckoutSession>(
        key,
        'GET',
        `/v1/checkout/sessions/${encodeURIComponent(row.stripeSessionId)}`,
      );
      if (session.status === 'open') {
        session = await stripeRequest<StripeCheckoutSession>(
          key,
          'POST',
          `/v1/checkout/sessions/${encodeURIComponent(row.stripeSessionId)}/expire`,
        );
      }
      if (session.metadata?.projectId !== row.projectId) {
        return this.expireOrder(row.projectId, row.id, 'payment_expired');
      }
      const result = await this.applySession(row.projectId, session, null);
      return result === 'paid' || result === 'expired';
    } catch (error) {
      await this.noteFailure(row.projectId, error);
      // Stripe is down or the key is gone: give it a day before releasing blind.
      if (Date.now() - new Date(row.reservedUntil).getTime() > SWEEP_GIVE_UP_MS) {
        return this.expireOrder(row.projectId, row.id, 'payment_expired');
      }
      throw error;
    }
  }
}
