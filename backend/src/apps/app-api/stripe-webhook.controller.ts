import {
  Controller,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../../config/app-config.service';
import { HostResolverService } from '../../site-host/host-resolver.service';
import { StorePublicService } from './store-public.service';
import { StoreRateLimiter } from './store-rate-limiter';

/** Mounted with a raw body parser in `main-apps.ts` and `main-sites.ts`. */
export const STRIPE_WEBHOOK_PATH = '/_api/v1/store/stripe';

/**
 * DYNAMIC-SITES-PLAN §19.2, DY4.6: webhooks from an owner's Stripe (`/_api/v1/store/stripe/<projectId>`). The raw body
 * (`main-apps.ts` keeps it unparsed) goes to the worker, which checks the signature with that site's own signing
 * secret, so an event for one site can never be applied to another. In production the host must be that site too.
 * Not behind `AppSiteGuard`: a refund still lands after the site is unpublished.
 */
@Controller('_api/v1/store/stripe')
export class StripeWebhookController {
  private readonly logger = new Logger('stripe-webhook');

  constructor(
    private readonly store: StorePublicService,
    private readonly hosts: HostResolverService,
    private readonly limits: StoreRateLimiter,
    private readonly config: AppConfigService,
  ) {}

  @Post(':projectId')
  @HttpCode(200)
  async receive(
    @Req() req: Request,
    @Res() res: Response,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<void> {
    const resolved = await this.hosts.resolve(req.headers.host ?? '');
    const production = this.config.get('core').NODE_ENV === 'production';
    if ((resolved && resolved.projectId !== projectId) || (!resolved && production)) {
      throw new NotFoundException();
    }
    if (!(await this.limits.allow('webhookPerSite', projectId))) {
      res.status(429).json({ received: false });
      return;
    }
    const payload = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!payload) {
      res.status(400).json({ received: false });
      return;
    }
    const signature = req.headers['stripe-signature'];
    try {
      const result = await this.store.stripeWebhook(
        projectId,
        payload,
        typeof signature === 'string' ? signature : undefined,
      );
      res.status(result.status).json({ received: result.status === 200 });
    } catch (error) {
      // Stripe retries a 5xx for up to three days; nothing was recorded, so the retry starts clean.
      this.logger.warn(
        `stripe.webhook_failed project=${projectId} ${error instanceof Error ? error.message : ''}`,
      );
      res.status(500).json({ received: false });
    }
  }
}
