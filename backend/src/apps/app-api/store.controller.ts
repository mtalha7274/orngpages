import { Public } from '../../auth/public.decorator';
import {
  type PlaceOrderResponse,
  PlaceOrderRequestSchema,
  type PublicOrder,
  type Quote,
  QuoteRequestSchema,
  type StoreInfo,
} from '@repo/shared/app';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { TurnstileVerifier } from '../../common/turnstile';
import { AnalyticsCollectorService } from '../../analytics/collector.service';
import { isCountedAgent } from '../../analytics/user-agent';
import { type AppSite } from './app-site.service';
import { AppSiteGuard, CurrentAppSite } from './app-site.guard';
import { StoreApiError, StorePublicService } from './store-public.service';
import { StoreRateLimiter } from './store-rate-limiter';

/** Faster than a person fills a checkout in: scripted (same as the lead form's time trap). */
const TIME_TRAP_MS = 3_000;

const ConfirmBodySchema = z.object({ token: z.string().min(1).max(64) });

function ipOf(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/**
 * DYNAMIC-SITES-PLAN §19.1, DY3.4–3.6, DY3.8: the store's public endpoints on every site host with a live store
 * (`/_api/v1/store/*`, same origin as the page). Answers are never cached: they carry live stock and buyer details.
 */
// Buyers, never owners: in the api process (the builder's preview hosts, PQ2.5) its global JwtAuthGuard must not run
// here. AppSiteGuard resolves the site from the host instead.
@Public()
@Controller('_api/v1/store')
@UseGuards(AppSiteGuard)
export class StoreController {
  private readonly logger = new Logger('store');

  constructor(
    private readonly store: StorePublicService,
    private readonly limits: StoreRateLimiter,
    private readonly turnstile: TurnstileVerifier,
    private readonly analytics: AnalyticsCollectorService,
  ) {}

  private async limit(req: Request, site: AppSite): Promise<void> {
    if (!(await this.limits.allow('readPerIp', site.projectId, ipOf(req)))) {
      throw new StoreApiError(
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait a minute and try again.',
      );
    }
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async info(@Req() req: Request, @CurrentAppSite() site: AppSite): Promise<StoreInfo> {
    await this.limit(req, site);
    return this.store.info(site);
  }

  @Post('quote')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async quote(
    @Req() req: Request,
    @CurrentAppSite() site: AppSite,
    @Body() body: unknown,
  ): Promise<Quote> {
    await this.limit(req, site);
    const parsed = QuoteRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new StoreApiError(422, 'VALIDATION_FAILED', 'That cart looks malformed.');
    }
    return this.store.quote(site, parsed.data);
  }

  @Post('orders')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async place(
    @Req() req: Request,
    @CurrentAppSite() site: AppSite,
    @Body() body: unknown,
  ): Promise<PlaceOrderResponse> {
    const ip = ipOf(req);
    const [perIp, perSite] = await Promise.all([
      this.limits.allow('orderPerIp', site.projectId, ip),
      this.limits.allow('orderPerSite', site.projectId),
    ]);
    if (!perIp || !perSite) {
      throw new StoreApiError(
        429,
        'RATE_LIMITED',
        'Too many orders. Please wait a little and try again.',
      );
    }
    const parsed = PlaceOrderRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new StoreApiError(422, 'VALIDATION_FAILED', 'Please check your details and try again.');
    }
    const request = parsed.data;
    // The hidden field and the time trap: a bot gets a normal-looking answer and nothing happens (it would adapt to a
    // clear refusal).
    const pretend: PlaceOrderResponse = {
      status: 'confirm_email',
      email: request.customer.email,
      orderId: randomUUID(),
    };
    if (
      request.website?.trim() ||
      !request.startedAt ||
      Date.now() - request.startedAt < TIME_TRAP_MS
    ) {
      this.logger.warn(`store.trapped project=${site.projectId}`);
      return pretend;
    }
    // O32: Turnstile only runs on platform hosts; custom domains confirm by email instead (Q16).
    if (
      site.platformHost &&
      this.turnstile.enabled &&
      !(await this.turnstile.verify(request.turnstileToken, ip, { action: 'store-order' }))
    ) {
      throw new StoreApiError(
        422,
        'VERIFICATION_FAILED',
        'Please complete the check and try again.',
      );
    }
    // A preview order emails nobody (PQ2.5), so the per-recipient cap doesn't apply to it.
    if (
      !site.platformHost &&
      site.env !== 'preview' &&
      !(await this.limits.allow(
        'emailPerRecipient',
        site.projectId,
        request.customer.email.toLowerCase(),
      ))
    ) {
      this.logger.warn(`store.recipient_capped project=${site.projectId}`);
      return pretend;
    }
    const placed = await this.store.placeOrder(site, request);
    // ANALYTICS-SEO-PLAN AS2.6: an order counts with its visit's source. A custom domain's order counts once it's
    // confirmed by email (`confirm` below); a card order when the buyer goes to pay.
    if (placed.status !== 'confirm_email') {
      this.countOrder(req, site);
    }
    return placed;
  }

  /** DY3.6: "Send it again" on the checkout's check-your-email step. Always answers the same. */
  @Post('orders/:id/resend')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async resend(
    @Req() req: Request,
    @CurrentAppSite() site: AppSite,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    await this.limit(req, site);
    await this.store.resendConfirmation(site, id, (email) =>
      this.limits.allow('emailPerRecipient', site.projectId, email),
    );
    return { ok: true };
  }

  @Get('orders/:id')
  @Header('Cache-Control', 'no-store')
  async order(
    @Req() req: Request,
    @CurrentAppSite() site: AppSite,
    @Param('id') id: string,
    @Query('t') token: string | undefined,
  ): Promise<PublicOrder> {
    await this.limit(req, site);
    return this.store.publicOrder(site, id, token ?? '');
  }

  /** DY4.5: back from Stripe without paying (the checkout's `released` link): the held stock goes back. */
  @Post('orders/:id/release')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async release(
    @Req() req: Request,
    @CurrentAppSite() site: AppSite,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    await this.limit(req, site);
    const parsed = ConfirmBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new StoreApiError(404, 'NOT_FOUND', "We couldn't find that order.");
    }
    await this.store.release(site, id, parsed.data.token);
    return { ok: true };
  }

  @Post('orders/:id/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async confirm(
    @Req() req: Request,
    @CurrentAppSite() site: AppSite,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PublicOrder> {
    await this.limit(req, site);
    const parsed = ConfirmBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new StoreApiError(
        404,
        'NOT_FOUND',
        "We couldn't find that order. Open the link from your email.",
      );
    }
    const order = await this.store.confirm(site, id, parsed.data.token);
    this.countOrder(req, site);
    return order;
  }

  private countOrder(req: Request, site: AppSite): void {
    const ua = req.headers['user-agent'];
    if (site.env !== 'preview' && isCountedAgent(ua)) {
      void this.analytics
        .action({ projectId: site.projectId, ip: ipOf(req), ua }, 'order')
        .catch(() => undefined);
    }
  }
}
