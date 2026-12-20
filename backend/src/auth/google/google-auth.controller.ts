import { Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { type AccountProduct, AccountProductSchema, parseSignupSource } from '@repo/shared';
import type { Request, Response } from 'express';
import { AppConfigService } from '../../config/app-config.service';
import { CurrentUser, type CurrentUserPayload } from '../current-user.decorator';
import { ForProduct } from '../for-product.decorator';
import { NoImpersonation } from '../no-impersonation.decorator';
import { Public } from '../public.decorator';
import { requestApp } from '../request-app';
import { TokenService } from '../token.service';
import { GoogleAuthService, type GoogleIntent, GoogleSignInFailure } from './google-auth.service';

/**
 * ANALYTICS-SEO-PLAN AS8.3: "Continue with Google". Throttled like the other auth routes. ORNGBOT-AUTH-PLAN BS2.5:
 * per product: OrngBot's app signs in OrngBot accounts, with its own redirect address, cookie and pages.
 */
@Throttle({ default: { limit: 10, ttl: 60_000 } })
@Controller('auth/google')
export class GoogleAuthController {
  constructor(
    private readonly google: GoogleAuthService,
    private readonly tokens: TokenService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * A plain link from the log-in and sign-up pages: off to Google with this attempt's state. The product comes from
   * the page the link was on (`Referer`, sent on a same-site link). `?app=bot|pages` is accepted when there's no
   * `Referer` (a browser or policy that strips it): it only picks which product's account the person signs in to,
   * with their own Google account, so it grants nothing a click on the other app's button wouldn't. On a sign-up,
   * `utm_source`, `utm_medium`, `utm_campaign` and `ref` (the referring site's domain) are where the visitor came from
   * (`SignupSourceSchema`), kept with this attempt for the sign-up hook.
   */
  @Public()
  @Get('start')
  async start(
    @Query('intent') intent: string | undefined,
    @Query('next') next: string | undefined,
    @Query('app') app: string | undefined,
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const kind: GoogleIntent = intent === 'signup' ? 'signup' : 'login';
    const source =
      kind === 'signup'
        ? parseSignupSource({
            utm_source: query.utm_source,
            utm_medium: query.utm_medium,
            utm_campaign: query.utm_campaign,
            referrer_domain: query.ref,
          })
        : undefined;
    const assistantAppUrl = this.config.get('assistant').ASSISTANT_APP_URL;
    const product: AccountProduct = req.headers.referer
      ? requestApp(req, assistantAppUrl)
      : (AccountProductSchema.safeParse(app).data ?? 'pages');
    try {
      res.redirect(302, await this.google.start({ intent: kind, product, next, source }));
    } catch (error) {
      this.fail(res, error, kind, product);
    }
  }

  /** AS8.5: a fresh Google sign-in to confirm deleting the account. Returns where to send the browser. */
  @ForProduct('any')
  @Post('reauth')
  @HttpCode(200)
  @NoImpersonation()
  async reauth(@CurrentUser() user: CurrentUserPayload): Promise<{ url: string }> {
    return {
      url: await this.google.start({
        intent: 'reauth',
        product: user.product ?? 'pages',
        next: '/account?delete=1',
        userId: user.id,
        loginHint: user.email,
      }),
    };
  }

  @Public()
  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const outcome = await this.google.callback(
        { code, state, error, host: forwardedHost(req) },
        { userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null },
      );
      const app = this.google.appUrl(outcome.product);
      if (outcome.kind === 'reauth') {
        res.redirect(302, `${app}${outcome.next ?? '/account'}`);
        return;
      }
      this.tokens.setSessionCookie(res, outcome.product, outcome.session.refreshToken.raw);
      const params = new URLSearchParams();
      if (outcome.isNew) params.set('new', '1');
      if (outcome.next) params.set('next', outcome.next);
      res.redirect(302, `${app}/auth/google/done${params.size ? `?${params.toString()}` : ''}`);
    } catch (failure) {
      this.fail(res, failure);
    }
  }

  /** Back to the page the owner came from, on its own product's app, with a code it explains calmly (no account
   * enumeration). */
  private fail(
    res: Response,
    error: unknown,
    intent: GoogleIntent = 'login',
    product: AccountProduct = 'pages',
  ): void {
    const known = error instanceof GoogleSignInFailure ? error : null;
    const from = known?.intent ?? intent;
    const page = from === 'reauth' ? 'account' : from === 'signup' ? 'signup' : 'login';
    const app = this.google.appUrl(known?.product ?? product);
    res.redirect(302, `${app}/${page}?google=${known?.code ?? 'failed'}`);
  }
}

/** The host the browser asked for: Caddy and Vite pass it on as `X-Forwarded-Host` or keep `Host`. */
function forwardedHost(req: Request): string | null {
  const forwarded = req.headers['x-forwarded-host'];
  const value = (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? req.headers.host;
  return value?.split(',')[0]?.trim() || null;
}
