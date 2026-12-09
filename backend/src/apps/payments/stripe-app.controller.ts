import {
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Post,
  Query,
  type RawBodyRequest,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../auth/public.decorator';
import { AppConfigService } from '../../config/app-config.service';
import { CardPaymentsService } from './card-payments.service';
import { readState } from './stripe-app';

/**
 * STORE-LEGAL-REVIEW §3: our Stripe App's two public routes on the api (`/api/v1/stripe-app/…`, both in the app's
 * manifest). The callback finishes "Connect Stripe" and sends the owner back to Store settings; the webhook takes
 * every connected account's payment events. Never on the internet-facing `apps` process: both need the master key.
 */
@Controller('stripe-app')
export class StripeAppController {
  private readonly logger = new Logger('stripe-app');

  constructor(
    private readonly payments: CardPaymentsService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const app = this.config.get('core').APP_URL.replace(/\/+$/, '');
    const started = state ? readState(this.config.get('store').STORE_LINK_SECRET, state) : null;
    const back = (result: 'connected' | 'failed') =>
      res.redirect(
        303,
        started
          ? `${app}/projects/${started.projectId}/store/settings?stripe=${result}`
          : `${app}/projects`,
      );
    if (!code || !state || error) {
      back('failed');
      return;
    }
    try {
      await this.payments.connectApp(code, state);
      back('connected');
    } catch (failure) {
      this.logger.warn(
        `stripe_app.connect_failed ${failure instanceof Error ? failure.message.slice(0, 200) : ''}`,
      );
      back('failed');
    }
  }

  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const payload = req.rawBody?.toString('utf8') ?? '';
    if (!payload) {
      res.status(400).json({ received: false });
      return;
    }
    try {
      const result = await this.payments.handleAppWebhook({ payload, signature });
      res.status(result.status).json({ received: result.status === 200 });
    } catch (error) {
      // Stripe retries a 5xx; nothing was recorded, so the retry starts clean.
      this.logger.warn(
        `stripe_app.webhook_failed ${error instanceof Error ? error.message.slice(0, 200) : ''}`,
      );
      res.status(500).json({ received: false });
    }
  }
}
