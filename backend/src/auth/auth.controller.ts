import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { AccountProduct } from '@repo/shared';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { ZodSerializerDto } from 'nestjs-zod';
import { AuthService, type RequestMeta } from './auth.service';
import { CurrentUser, type CurrentUserPayload } from './current-user.decorator';
import {
  AuthSessionDto,
  ForgotPasswordRequestDto,
  ImpersonateRequestDto,
  LoginRequestDto,
  ResendVerificationRequestDto,
  ResetPasswordRequestDto,
  SignupRequestDto,
  SignupResponseDto,
  VerifyEmailRequestDto,
  VerifyEmailResponseDto,
} from './dto';
import { AppConfigService } from '../config/app-config.service';
import { ForProduct } from './for-product.decorator';
import { NoImpersonation } from './no-impersonation.decorator';
import { Public } from './public.decorator';
import { requestApp } from './request-app';
import { AUTH_COOKIE_PATH, refreshCookieNameFor, TokenService } from './token.service';

/** CHAT-RELIABILITY-PLAN R5.1: set by signup, traded for a session by `refresh` once the email is verified. One per
 * product (ORNGBOT-AUTH-PLAN BS2.2): locally both apps share `localhost`. */
const SIGNUP_CLAIM_COOKIE_NAMES: Record<AccountProduct, string> = {
  pages: 'orngpages_signup',
  bot: 'orngbot_signup',
};
const SIGNUP_CLAIM_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function requestMeta(req: Request): RequestMeta {
  return { userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null };
}

/**
 * 10/min per IP on every route here (B3.2.2), overriding the global `default` throttler for this controller.
 * ORNGBOT-AUTH-PLAN BS2: every route works for the product the request comes from (`requestApp`): OrngBot's app signs
 * in OrngBot accounts, OrngPages' signs in OrngPages accounts, each with its own cookie.
 */
@Throttle({ default: { limit: 10, ttl: 60_000 } })
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    private readonly config: AppConfigService,
  ) {}

  private productOf(req: Request): AccountProduct {
    return requestApp(req, this.config.get('assistant').ASSISTANT_APP_URL);
  }

  /** No session: the verification link signs the owner in (`verify-email`), and then this browser too, through
   * the signup claim cookie and `refresh` (CHAT-RELIABILITY-PLAN R5). */
  @Public()
  @Post('signup')
  @ZodSerializerDto(SignupResponseDto)
  async signup(
    @Body() body: SignupRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const product = this.productOf(req);
    const { claim, ...response } = await this.auth.signup(body, req.ip ?? null, product);
    res.cookie(SIGNUP_CLAIM_COOKIE_NAMES[product], claim, this.signupClaimCookieOptions());
    return response;
  }

  @Public()
  @Post('login')
  @ZodSerializerDto(AuthSessionDto)
  async login(
    @Body() body: LoginRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const product = this.productOf(req);
    const result = await this.auth.login(body, requestMeta(req), product);
    this.tokens.setSessionCookie(res, product, result.refreshToken.raw);
    return result.session;
  }

  /** ADMIN-PLAN A4.1: the app's `/impersonate` page trades an "Open as user" link for a session (OrngBot's app for an
   * OrngBot account, you 2026-12-14). */
  @Public()
  @Post('impersonate')
  @ZodSerializerDto(AuthSessionDto)
  async impersonate(
    @Body() body: ImpersonateRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const product = this.productOf(req);
    const result = await this.auth.startImpersonation(body.token, requestMeta(req), product);
    this.tokens.setSessionCookie(res, product, result.refreshToken.raw);
    return result.session;
  }

  @Public()
  @Post('refresh')
  // Runs on every page load and in every open tab, and needs a valid refresh cookie, so it gets more room than
  // the credential routes; a shared office IP shouldn't log owners out.
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ZodSerializerDto(AuthSessionDto)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const product = this.productOf(req);
    const refreshToken = req.cookies?.[refreshCookieNameFor(product)] as string | undefined;
    const claimCookie = SIGNUP_CLAIM_COOKIE_NAMES[product];
    const claim = req.cookies?.[claimCookie] as string | undefined;
    // R5.2: no session yet, but this browser signed up and the email has since been verified (anywhere).
    if (!refreshToken && claim) {
      const { result, spent } = await this.auth.claimSignupSession(
        claim,
        requestMeta(req),
        product,
      );
      if (spent) {
        res.clearCookie(claimCookie, { path: AUTH_COOKIE_PATH });
      }
      if (result) {
        this.tokens.setSessionCookie(res, product, result.refreshToken.raw);
        return result.session;
      }
    }
    try {
      const result = await this.auth.refresh(refreshToken, requestMeta(req), product);
      this.tokens.setSessionCookie(res, product, result.refreshToken.raw);
      return result.session;
    } catch (error) {
      // A refused session (expired, reused, or another product's) is cleared, so the app stops presenting it.
      if (refreshToken) this.tokens.clearSessionCookie(res, product);
      throw error;
    }
  }

  // Public: identified by the refresh cookie itself, not a (possibly already-expired) access token — the
  // frontend calls this without a Bearer token (see frontend/src/features/auth/api.ts's `logout()`).
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const product = this.productOf(req);
    await this.auth.logout(req.cookies?.[refreshCookieNameFor(product)]);
    await this.discardSignupClaim(req, res, product);
    this.tokens.clearSessionCookie(res, product);
  }

  /** Ends every session of this account (only this product's: the other product's account is another account). */
  @ForProduct('any')
  @NoImpersonation()
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(
    @CurrentUser() user: CurrentUserPayload,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutAll(user.id);
    this.tokens.clearSessionCookie(res, user.product ?? this.productOf(req));
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @ZodSerializerDto(VerifyEmailResponseDto)
  async verifyEmail(
    @Body() body: VerifyEmailRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const product = this.productOf(req);
    const result = await this.auth.verifyEmail(body.token, requestMeta(req), product);
    // Opened in the browser that signed up: it has its session now, so the claim must not outlive a logout.
    await this.discardSignupClaim(req, res, product);
    this.tokens.setSessionCookie(res, result.product, result.refreshToken.raw);
    return { ...result.session, pendingPrompt: result.pendingPrompt, next: result.next };
  }

  @Public()
  @Post('resend-verification')
  @HttpCode(204)
  async resendVerification(
    @Body() body: ResendVerificationRequestDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.auth.resendVerification(body, this.productOf(req));
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(204)
  async forgotPassword(@Body() body: ForgotPasswordRequestDto, @Req() req: Request): Promise<void> {
    await this.auth.forgotPassword(body.email, this.productOf(req));
  }

  @Public()
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@Body() body: ResetPasswordRequestDto, @Req() req: Request): Promise<void> {
    await this.auth.resetPassword(body.token, body.password, this.productOf(req));
  }

  private async discardSignupClaim(
    req: Request,
    res: Response,
    product: AccountProduct,
  ): Promise<void> {
    const name = SIGNUP_CLAIM_COOKIE_NAMES[product];
    const claim = req.cookies?.[name] as string | undefined;
    if (claim) {
      await this.auth.discardSignupClaim(claim);
      res.clearCookie(name, { path: AUTH_COOKIE_PATH });
    }
  }

  private signupClaimCookieOptions() {
    return { ...this.tokens.refreshCookieOptions(), maxAge: SIGNUP_CLAIM_MAX_AGE_MS };
  }
}
