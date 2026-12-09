import {
  CARD_RESERVE_MINUTES,
  CONFIRM_HOURS,
  enabledFulfilments,
  orderPaymentMethod,
  ordersCeiling,
  paymentChoices,
  paymentInstructions,
  paymentLabel,
  paymentOptions,
  type Fulfilment,
  type PaymentChoice,
  type PlaceOrderRequest,
  type PlaceOrderResponse,
  priceCart,
  scrubSecrets,
  type PublicOrder,
  type Quote,
  type QuoteRequest,
  type StoreErrorCode,
  storeOrdering,
  type StoreInfo,
  type StoreSettings,
} from '@repo/shared/app';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { type DataSource, IsNull } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { evaluateSubscription } from '../../plans/entitlement.service';
import { AppConfigService } from '../../config/app-config.service';
import {
  AppOrderEntity,
  AppOrderLineEntity,
  type SubscriptionEntity,
} from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { AppDbService, type AppScope } from '../app-db.service';
import { PAYMENT_CANCEL_REASONS } from '../payments/payment-jobs';
import {
  hashOrderToken,
  mergeLines,
  type OrderJob,
  orderPath,
  orderToken,
  orderTokenMatches,
  parseStoreSettings,
  resolveItems,
  returnStock,
  STORE_JOBS,
  storeCollections,
  type StockChangedJob,
  StockShortError,
  nextOrderNumber,
  takeStock,
  type StoreCollections,
} from '../store/store-core';
import type { AppSite } from './app-site.service';
import { PaymentsBridge } from './payments-bridge';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A store call that failed in a way the buyer can act on; the global filter sends `{ error: { code, message,
 * details?: { quote } } }` (`StoreErrorBody`). */
export class StoreApiError extends HttpException {
  constructor(status: number, code: StoreErrorCode, message: string, quote?: Quote) {
    super({ code, message, ...(quote ? { details: { quote } } : {}) }, status);
  }
}

interface StoreOwnerState {
  settings: StoreSettings;
  /** The owner's plan includes a store and the account isn't suspended (DY3.12). */
  allowed: boolean;
  /** The plan whose orders ceiling applies (SR0.3); null without one. */
  plan: string | null;
  /** DY4: Stripe is connected and its webhook can tell us about payments. */
  cardReady: boolean;
  /** The connected key is a test key. */
  testMode: boolean;
}

const JOB_OPTIONS = {
  attempts: 5,
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 60 * 60 },
};

/**
 * DYNAMIC-SITES-PLAN §19.1, DY3.4–3.6, DY3.8: the store's public side, on the `apps` process. Every price, name and
 * stock level comes from the site's live records; the browser's numbers are only compared, never used. Orders and
 * stock change in one transaction on the app role (RLS), scoped to the site the host resolved to.
 */
@Injectable()
export class StorePublicService {
  private readonly logger = new Logger(StorePublicService.name);

  constructor(
    private readonly db: AppDbService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectQueue(QUEUE_NAMES.store) private readonly queue: Queue,
    private readonly config: AppConfigService,
    private readonly payments: PaymentsBridge,
  ) {}

  private collections(site: AppSite): StoreCollections {
    const store = storeCollections(site.definition.schema);
    if (!store) {
      throw new StoreApiError(404, 'NOT_FOUND', "This site doesn't have a store.");
    }
    return store;
  }

  /** The store settings and whether ordering is allowed, from the few columns the app role may read (034). */
  async ownerState(projectId: string): Promise<StoreOwnerState> {
    const [row] = (await this.dataSource.query(
      `SELECT p."storeSettings" AS settings, p."cardPayments" AS card, u."suspendedAt" AS "suspendedAt",
              s.plan, s.status, s."endsAt", s."pastDueSince"
         FROM projects p
         JOIN users u ON u.id = p."userId"
         LEFT JOIN subscriptions s ON s."userId" = p."userId" AND s.product = 'pages'
        WHERE p.id = $1 AND p."deletedAt" IS NULL`,
      [projectId],
    )) as {
      settings: unknown;
      card: { webhook: string; livemode: boolean } | null;
      suspendedAt: Date | null;
      plan: string | null;
      status: SubscriptionEntity['status'] | null;
      endsAt: Date | null;
      pastDueSince: Date | null;
    }[];
    if (!row) {
      return {
        settings: parseStoreSettings(null),
        allowed: false,
        plan: null,
        cardReady: false,
        testMode: false,
      };
    }
    const billing = this.config.get('billing').BILLING_ENABLED;
    const plan = !billing
      ? 'pro'
      : row.status &&
          evaluateSubscription({
            status: row.status,
            endsAt: row.endsAt,
            pastDueSince: row.pastDueSince,
          }).allowed
        ? row.plan
        : null;
    return {
      settings: parseStoreSettings(row.settings),
      // STORE-REMOVAL-PLAN SX1: no store takes orders any more; checkout turns into the order request form.
      allowed: !row.suspendedAt && storeOrdering(plan),
      plan,
      cardReady: row.card !== null && row.card.webhook !== 'missing',
      testMode: row.card !== null && !row.card.livemode,
    };
  }

  /**
   * SR0.3: the account's live orders this month against its plan's ceiling. Past it the buyer is asked to get in touch
   * (the checkout's request form is SR4.1) and our team hears once a month.
   */
  private async assertUnderCeiling(site: AppSite, state: StoreOwnerState): Promise<void> {
    const [row] = await this.dataSource.query<{ n: string }[]>(
      `SELECT orngpages_owner_orders_month($1)::text AS n`,
      [site.projectId],
    );
    const count = Number(row?.n ?? 0);
    const ceiling = ordersCeiling(state.plan);
    if (count < ceiling) {
      return;
    }
    this.logger.warn(
      `store.orders_ceiling projectId=${site.projectId} count=${count} ceiling=${ceiling}`,
    );
    const month = new Date().toISOString().slice(0, 7);
    await this.queue.add(
      STORE_JOBS.ordersCeiling,
      { projectId: site.projectId, count, ceiling },
      { jobId: `orders-ceiling-${site.projectId}-${month}`, removeOnComplete: false, attempts: 3 },
    );
    throw new StoreApiError(
      403,
      'NOT_AVAILABLE',
      'Online ordering is paused right now. Please contact us to place your order.',
    );
  }

  async info(site: AppSite): Promise<StoreInfo> {
    this.collections(site);
    const { settings, allowed, cardReady, testMode } = await this.ownerState(site.projectId);
    const { TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY } = this.config.get('spam');
    return {
      open: settings.open && allowed,
      currency: site.definition.settings.currency,
      fulfilments: enabledFulfilments(settings),
      pickup: settings.pickup.enabled
        ? { address: settings.pickup.address, instructions: settings.pickup.instructions }
        : null,
      delivery: settings.delivery.enabled
        ? {
            fee: settings.delivery.fee,
            freeOver: settings.delivery.freeOver,
            area: settings.delivery.area,
          }
        : null,
      shipping: settings.shipping.enabled
        ? { fee: settings.shipping.fee, freeOver: settings.shipping.freeOver }
        : null,
      taxMode: settings.tax.mode,
      taxRate: settings.tax.rate,
      // PQ2.5: the preview takes test orders, never a card.
      payments: paymentOptions(settings, cardReady && site.env !== 'preview'),
      testMode: site.env !== 'preview' && cardReady && settings.card.enabled && testMode,
      turnstileSiteKey:
        site.platformHost && TURNSTILE_SITE_KEY && TURNSTILE_SECRET_KEY ? TURNSTILE_SITE_KEY : null,
      requestForm: site.env === 'preview' ? null : await this.requestForm(site.deploymentId),
    };
  }

  /** SR4.1: the published order request form (`order` when there is one), for a paused checkout. */
  private async requestForm(deploymentId: string): Promise<StoreInfo['requestForm']> {
    const [row] = await this.dataSource.query<
      {
        forms:
          | {
              formKey: string;
              phone: 'required' | 'optional' | 'hidden';
              fields?: { name: string; required: boolean }[];
            }[]
          | null;
      }[]
    >(`SELECT snapshot->'forms' AS forms FROM deployments WHERE id = $1`, [deploymentId]);
    // CLONE-IMPORT-PLAN LF2.4: the request sends a name, email, phone and message only, so a form that requires
    // other answers (a booking's date) can't take it.
    const forms = (row?.forms ?? []).filter((entry) =>
      (entry.fields ?? []).every(
        (field) => !field.required || ['name', 'email', 'phone', 'message'].includes(field.name),
      ),
    );
    const form = forms.find((entry) => entry.formKey === 'order') ?? forms[0];
    return form ? { formKey: form.formKey, phone: form.phone } : null;
  }

  private async priced(
    scope: AppScope,
    site: AppSite,
    store: StoreCollections,
    lines: QuoteRequest['lines'],
    state: StoreOwnerState,
    fulfilment: Fulfilment | undefined,
  ) {
    const items = await resolveItems(scope, store, mergeLines(lines));
    const chosen = fulfilment ?? enabledFulfilments(state.settings)[0] ?? 'PICKUP';
    const settings = state.allowed ? state.settings : { ...state.settings, open: false };
    const quote = priceCart(items, settings, chosen, site.definition.settings.currency);
    return { items, quote };
  }

  async quote(site: AppSite, request: QuoteRequest): Promise<Quote> {
    const store = this.collections(site);
    const state = await this.ownerState(site.projectId);
    return this.db.withAppScope(
      site.projectId,
      'live',
      async (scope) =>
        (await this.priced(scope, site, store, request.lines, state, request.fulfilment)).quote,
    );
  }

  /**
   * DY3.5: one transaction: recompute, the next order number, the order and its lines, and (platform hosts) the stock.
   * Any failure rolls all of it back. Custom domains (Q16) take no stock until the buyer confirms by email.
   */
  async placeOrder(site: AppSite, request: PlaceOrderRequest): Promise<PlaceOrderResponse> {
    const store = this.collections(site);
    const state = await this.ownerState(site.projectId);
    if (!state.allowed || !state.settings.open) {
      throw new StoreApiError(
        403,
        'NOT_AVAILABLE',
        'Ordering is paused right now. Please check back soon.',
      );
    }
    if (!enabledFulfilments(state.settings).includes(request.fulfilment)) {
      throw new StoreApiError(422, 'NOT_AVAILABLE', 'Choose another way to get your order.');
    }
    if (request.fulfilment !== 'PICKUP' && !request.address) {
      throw new StoreApiError(422, 'VALIDATION_FAILED', 'Add the address for your order.');
    }
    // SR8: a checkout built before the payment methods sends PAY_LATER, or nothing: the first way that isn't a card.
    const choices = paymentChoices(state.settings, state.cardReady && site.env !== 'preview');
    const payment =
      request.payment === undefined || request.payment === 'PAY_LATER'
        ? choices.find((choice) => choice !== 'CARD')
        : request.payment;
    if (!payment || !choices.includes(payment)) {
      throw new StoreApiError(422, 'NOT_AVAILABLE', 'Choose another way to pay.');
    }
    if (site.env === 'preview') {
      return this.placeTestOrder(site, store, state, request, payment);
    }
    await this.assertUnderCeiling(site, state);
    const card = payment === 'CARD';
    // Q16: pay-later orders on a custom domain wait for the buyer's email; a card payment is its own proof (§19.2).
    const confirmFirst = !site.platformHost && !card;
    const orderId = uuidv7();
    const token = orderToken(orderId, this.config.get('store').STORE_LINK_SECRET);
    let stockTaken = false;
    let number: number;
    try {
      ({ number, stockTaken } = await this.db.withAppScope(
        site.projectId,
        'live',
        async (scope) => {
          const { items, quote } = await this.priced(
            scope,
            site,
            store,
            request.lines,
            state,
            request.fulfilment,
          );
          if (!quote.ok) {
            throw new StoreApiError(
              409,
              'OUT_OF_STOCK',
              'Some items changed since you added them. Check your order and try again.',
              quote,
            );
          }
          if (quote.total !== request.expectedTotal) {
            throw new StoreApiError(
              409,
              'PRICE_CHANGED',
              'Prices changed since you opened checkout. Check the new total and place your order again.',
              quote,
            );
          }
          const taken = confirmFirst ? false : await takeStock(scope, items);
          const next = await nextOrderNumber(scope);
          const now = new Date();
          await scope.manager.getRepository(AppOrderEntity).insert({
            id: orderId,
            ...scope.where,
            number: next,
            status: 'NEW',
            paymentStatus: card ? 'PENDING' : 'UNPAID',
            paymentMethod: orderPaymentMethod(payment),
            // A card order stays out of the owner's list until Stripe says it was paid.
            confirmedAt: confirmFirst || card ? null : now,
            reservedUntil: card ? new Date(now.getTime() + CARD_RESERVE_MINUTES * 60_000) : null,
            confirmExpiresAt: confirmFirst
              ? new Date(now.getTime() + CONFIRM_HOURS * 3_600_000)
              : null,
            stockTakenAt: taken ? now : null,
            currency: quote.currency,
            subtotal: quote.subtotal,
            shippingFee: quote.fee,
            tax: quote.tax,
            taxMode: quote.taxMode,
            total: quote.total,
            fulfilment: quote.fulfilment,
            customerName: request.customer.name,
            customerEmail: request.customer.email,
            customerPhone: request.customer.phone ?? null,
            address: quote.fulfilment === 'PICKUP' ? null : (request.address ?? null),
            // DY4.2: a key pasted into the note is cut before it's stored.
            note: request.note ? scrubSecrets(request.note).text : null,
            accessTokenHash: hashOrderToken(token),
          });
          await scope.manager.getRepository(AppOrderLineEntity).insert(
            quote.lines.map((line, position) => ({
              id: uuidv7(),
              orderId,
              projectId: scope.projectId,
              env: scope.env,
              productId: line.productId,
              variantId: line.variantId,
              name: line.name,
              optionsLabel: line.optionsLabel,
              unitPrice: line.unitPrice,
              quantity: line.quantity,
              lineTotal: line.lineTotal,
              position,
            })),
          );
          return { number: next, stockTaken: taken };
        },
      ));
    } catch (error) {
      if (error instanceof StockShortError) {
        // Someone else got the last one between the quote and the decrement: show the buyer what's left.
        const quote = await this.quote(site, {
          lines: request.lines,
          fulfilment: request.fulfilment,
        });
        throw new StoreApiError(
          409,
          'OUT_OF_STOCK',
          'Some items just sold out. Check your order and try again.',
          quote,
        );
      }
      throw error;
    }

    if (stockTaken) {
      await this.stockChanged(site.projectId);
    }
    if (card) {
      return this.startCardPayment(site, orderId, number);
    }
    const job: OrderJob = { projectId: site.projectId, orderId, host: site.host };
    await this.queue.add(STORE_JOBS.orderPlaced, job, JOB_OPTIONS);
    this.logger.log(
      `store.order_placed project=${site.projectId} number=${number} confirm=${confirmFirst}`,
    );
    return confirmFirst
      ? { status: 'confirm_email', email: request.customer.email, orderId }
      : { status: 'placed', number, orderUrl: orderPath(orderId, token) };
  }

  /**
   * PROTOTYPE-QUALITY-PLAN PQ2.5: an order placed in the builder's preview. Priced from the shop like any order, then
   * kept with the preview's test data: confirmed at once, no stock taken, nobody emailed, never charged. The owner sees it
   * under Preview in Cloud (Store and Database).
   */
  private async placeTestOrder(
    site: AppSite,
    store: StoreCollections,
    state: StoreOwnerState,
    request: PlaceOrderRequest,
    payment: PaymentChoice,
  ): Promise<PlaceOrderResponse> {
    // The products are the owner's content, kept with the live data.
    const { quote } = await this.db.withAppScope(site.projectId, 'live', (scope) =>
      this.priced(scope, site, store, request.lines, state, request.fulfilment),
    );
    if (!quote.ok) {
      throw new StoreApiError(
        409,
        'OUT_OF_STOCK',
        'Some items changed since you added them. Check your order and try again.',
        quote,
      );
    }
    if (quote.total !== request.expectedTotal) {
      throw new StoreApiError(
        409,
        'PRICE_CHANGED',
        'Prices changed since you opened checkout. Check the new total and place your order again.',
        quote,
      );
    }
    const orderId = uuidv7();
    const token = orderToken(orderId, this.config.get('store').STORE_LINK_SECRET);
    const number = await this.db.withAppScope(site.projectId, 'preview', async (scope) => {
      const next = await nextOrderNumber(scope);
      await scope.manager.getRepository(AppOrderEntity).insert({
        id: orderId,
        ...scope.where,
        number: next,
        status: 'NEW',
        paymentStatus: 'UNPAID',
        paymentMethod: orderPaymentMethod(payment),
        confirmedAt: new Date(),
        currency: quote.currency,
        subtotal: quote.subtotal,
        shippingFee: quote.fee,
        tax: quote.tax,
        taxMode: quote.taxMode,
        total: quote.total,
        fulfilment: quote.fulfilment,
        customerName: request.customer.name,
        customerEmail: request.customer.email,
        customerPhone: request.customer.phone ?? null,
        address: quote.fulfilment === 'PICKUP' ? null : (request.address ?? null),
        note: request.note ? scrubSecrets(request.note).text : null,
        accessTokenHash: hashOrderToken(token),
      });
      await scope.manager.getRepository(AppOrderLineEntity).insert(
        quote.lines.map((line, position) => ({
          id: uuidv7(),
          orderId,
          projectId: scope.projectId,
          env: scope.env,
          productId: line.productId,
          variantId: line.variantId,
          name: line.name,
          optionsLabel: line.optionsLabel,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          lineTotal: line.lineTotal,
          position,
        })),
      );
      return next;
    });
    this.logger.log(`store.test_order_placed project=${site.projectId} number=${number}`);
    return { status: 'placed', number, orderUrl: orderPath(orderId, token) };
  }

  /**
   * DY4.5: the worker creates the Checkout Session with the owner's key. If it can't, the order is closed and its
   * stock goes back at once, and the buyer can choose again.
   */
  private async startCardPayment(
    site: AppSite,
    orderId: string,
    number: number,
  ): Promise<PlaceOrderResponse> {
    try {
      const { url } = await this.payments.checkout({
        projectId: site.projectId,
        orderId,
        host: site.host,
      });
      this.logger.log(`store.card_checkout project=${site.projectId} number=${number}`);
      return { status: 'redirect', url };
    } catch (error) {
      this.logger.warn(
        `store.card_checkout_failed project=${site.projectId} order=${orderId} ${error instanceof Error ? error.message : ''}`,
      );
      await this.closeUnpaid(site.projectId, orderId, 'payment_failed');
      throw new StoreApiError(
        503,
        'PAYMENT_UNAVAILABLE',
        "Card payments aren't working right now. Try again in a minute, or choose another way to pay.",
      );
    }
  }

  /** A card order that never reached Stripe: closed here, on the app role (no key needed). */
  private async closeUnpaid(projectId: string, orderId: string, reason: string): Promise<void> {
    const returned = await this.db.withAppScope(projectId, 'live', async (scope) => {
      const repo = scope.manager.getRepository(AppOrderEntity);
      const order = await repo.findOne({
        where: { ...scope.where, id: orderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order || order.paymentStatus !== 'PENDING' || order.stripeSessionId) {
        return false;
      }
      if (order.stockTakenAt) {
        await returnStock(scope, await this.lines(scope, orderId));
      }
      await repo.update(
        { ...scope.where, id: orderId },
        {
          paymentStatus: 'EXPIRED',
          status: 'CANCELLED',
          cancelReason: reason,
          cancelledAt: new Date(),
          stockTakenAt: null,
          reservedUntil: null,
        },
      );
      return Boolean(order.stockTakenAt);
    });
    if (returned) {
      await this.stockChanged(projectId);
    }
  }

  /**
   * DY4.5: the buyer came back from Stripe without paying (the checkout's `released` link). The worker expires the
   * session first, so the stock never goes back while a payment could still complete.
   */
  async release(site: AppSite, id: string, token: string): Promise<void> {
    const order = await this.db.withAppScope(site.projectId, site.env ?? 'live', (scope) =>
      this.findOrder(scope, id, token),
    );
    if (order.paymentMethod !== 'STRIPE' || order.paymentStatus !== 'PENDING') {
      return;
    }
    if (!order.stripeSessionId) {
      await this.closeUnpaid(site.projectId, id, 'payment_released');
      return;
    }
    await this.payments
      .release({ projectId: site.projectId, orderId: id })
      .catch((error: unknown) => {
        // The sweep releases it when the hold runs out.
        this.logger.warn(
          `store.release_failed order=${id} ${error instanceof Error ? error.message : ''}`,
        );
      });
  }

  /** DY4.6: a webhook from the owner's Stripe, checked and applied by the worker. */
  async stripeWebhook(projectId: string, payload: string, signature: string | undefined) {
    return this.payments.webhook({ projectId, payload, signature });
  }

  /** The apps process can't bump `projects.dataRevision`; the worker does, and re-renders the pages. */
  private async stockChanged(projectId: string): Promise<void> {
    const job: StockChangedJob = { projectId };
    await this.queue.add(STORE_JOBS.stockChanged, job, {
      ...JOB_OPTIONS,
      // Many orders in a burst fold into one refresh (the refresh itself is debounced too).
      jobId: `stock-changed-${projectId}-${Math.floor(Date.now() / 5_000)}`,
    });
  }

  private async findOrder(
    scope: AppScope,
    id: string,
    token: string,
    lock = false,
  ): Promise<AppOrderEntity> {
    if (!UUID_RE.test(id) || !token) {
      throw new StoreApiError(
        404,
        'NOT_FOUND',
        "We couldn't find that order. Open the link from your email.",
      );
    }
    const order = await scope.manager.getRepository(AppOrderEntity).findOne({
      where: { ...scope.where, id },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!order || !orderTokenMatches(token, order.accessTokenHash)) {
      throw new StoreApiError(
        404,
        'NOT_FOUND',
        "We couldn't find that order. Open the link from your email.",
      );
    }
    return order;
  }

  private async lines(scope: AppScope, orderId: string): Promise<AppOrderLineEntity[]> {
    return scope.manager.getRepository(AppOrderLineEntity).find({
      where: { ...scope.where, orderId },
      order: { position: 'ASC' },
    });
  }

  private publicView(
    order: AppOrderEntity,
    lines: AppOrderLineEntity[],
    settings: StoreSettings,
  ): PublicOrder {
    const card = order.paymentMethod === 'STRIPE';
    const expired =
      (card && order.paymentStatus === 'EXPIRED') ||
      (!card &&
        order.confirmedAt === null &&
        (order.cancelReason === 'expired' ||
          (order.confirmExpiresAt !== null && order.confirmExpiresAt.getTime() <= Date.now())));
    const soldOut = order.cancelReason === 'sold_out';
    const systemReason =
      order.cancelReason === 'expired' ||
      order.cancelReason === 'sold_out' ||
      PAYMENT_CANCEL_REASONS.has(order.cancelReason ?? '');
    return {
      number: order.number,
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      paymentLabel: paymentLabel(order.paymentMethod, settings),
      awaitingPayment: card && order.paymentStatus === 'PENDING',
      awaitingConfirmation:
        !card && order.confirmedAt === null && order.status !== 'CANCELLED' && !expired,
      expired,
      soldOut,
      cancelMessage:
        order.status === 'CANCELLED' && order.cancelReason && !systemReason
          ? order.cancelReason
          : null,
      createdAt: order.createdAt.toISOString(),
      currency: order.currency,
      lines: lines.map((line) => ({
        name: line.name,
        optionsLabel: line.optionsLabel,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        lineTotal: line.lineTotal,
      })),
      subtotal: order.subtotal,
      fee: order.shippingFee,
      tax: order.tax,
      taxMode: order.taxMode,
      total: order.total,
      fulfilment: order.fulfilment,
      testMode: order.paymentLivemode === false,
      customerName: order.customerName,
      address: order.address,
      pickup:
        order.fulfilment === 'PICKUP'
          ? { address: settings.pickup.address, instructions: settings.pickup.instructions }
          : null,
      paymentInstructions: paymentInstructions(order.paymentMethod, settings, order.number),
    };
  }

  /**
   * DY3.6: the confirmation email again, for an order still waiting. Knowing the id alone shows nothing; the email
   * goes only to the address on the order, at most a few a day.
   */
  async resendConfirmation(
    site: AppSite,
    id: string,
    allow: (email: string) => Promise<boolean>,
  ): Promise<void> {
    if (!UUID_RE.test(id)) {
      return;
    }
    const order = await this.db.withAppScope(site.projectId, site.env ?? 'live', (scope) =>
      scope.manager.getRepository(AppOrderEntity).findOne({ where: { ...scope.where, id } }),
    );
    const waiting =
      order &&
      order.confirmedAt === null &&
      order.status !== 'CANCELLED' &&
      order.confirmExpiresAt !== null &&
      order.confirmExpiresAt.getTime() > Date.now();
    if (waiting && (await allow(order.customerEmail.toLowerCase()))) {
      const job: OrderJob = { projectId: site.projectId, orderId: id, host: site.host };
      await this.queue.add(STORE_JOBS.confirmResend, job, JOB_OPTIONS);
    }
  }

  /** DY3.8: the buyer's order page. */
  async publicOrder(site: AppSite, id: string, token: string): Promise<PublicOrder> {
    const { settings } = await this.ownerState(site.projectId);
    return this.db.withAppScope(site.projectId, site.env ?? 'live', async (scope) => {
      const order = await this.findOrder(scope, id, token);
      return this.publicView(order, await this.lines(scope, order.id), settings);
    });
  }

  /**
   * DY3.6: the buyer confirms a custom-domain order from the email link (a button on the order page, so a mail
   * scanner opening the link confirms nothing). Takes stock then; an item that sold out meanwhile cancels the order and
   * the page says so. Confirming twice is harmless.
   */
  async confirm(site: AppSite, id: string, token: string): Promise<PublicOrder> {
    const { settings } = await this.ownerState(site.projectId);
    const outcome = await this.db
      .withAppScope(site.projectId, site.env ?? 'live', async (scope) => {
        const order = await this.findOrder(scope, id, token, true);
        const lines = await this.lines(scope, order.id);
        if (order.confirmedAt !== null || order.status === 'CANCELLED') {
          return { order, lines, confirmed: false, stockTaken: false };
        }
        const now = new Date();
        if (order.confirmExpiresAt && order.confirmExpiresAt.getTime() <= now.getTime()) {
          await scope.manager
            .getRepository(AppOrderEntity)
            .update(
              { ...scope.where, id: order.id },
              { status: 'CANCELLED', cancelReason: 'expired', cancelledAt: now },
            );
          order.status = 'CANCELLED';
          order.cancelReason = 'expired';
          return { order, lines, confirmed: false, stockTaken: false };
        }
        const stockTaken = await takeStock(
          scope,
          lines.map((line) => ({
            stockRecordId: line.variantId ?? line.productId,
            quantity: line.quantity,
          })),
        );
        await scope.manager
          .getRepository(AppOrderEntity)
          .update(
            { ...scope.where, id: order.id },
            { confirmedAt: now, stockTakenAt: stockTaken ? now : null },
          );
        order.confirmedAt = now;
        return { order, lines, confirmed: true, stockTaken };
      })
      .catch(async (error: unknown) => {
        if (!(error instanceof StockShortError)) {
          throw error;
        }
        // Every decrement was rolled back; close the order as sold out in its own transaction.
        return this.db.withAppScope(site.projectId, 'live', async (scope) => {
          const now = new Date();
          await scope.manager
            .getRepository(AppOrderEntity)
            .update(
              { ...scope.where, id, confirmedAt: IsNull() },
              { status: 'CANCELLED', cancelReason: 'sold_out', cancelledAt: now },
            );
          const order = await this.findOrder(scope, id, token);
          return { order, lines: await this.lines(scope, id), confirmed: false, stockTaken: false };
        });
      });
    if (outcome.confirmed) {
      const job: OrderJob = { projectId: site.projectId, orderId: id, host: site.host };
      await this.queue.add(STORE_JOBS.orderConfirmed, job, JOB_OPTIONS);
      if (outcome.stockTaken) {
        await this.stockChanged(site.projectId);
      }
    }
    return this.publicView(outcome.order, outcome.lines, settings);
  }
}
