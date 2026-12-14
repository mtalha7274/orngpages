import { BuilderChatPolicy } from '../platform/builder-chat.policy';
import { createHash, randomBytes } from 'node:crypto';
import {
  type AccountProduct,
  ASSISTANT_PRODUCT_NAME,
  type AuthSession,
  isReturnPathFor,
  type LoginRequest,
  normalizeEmail,
  type ResendVerificationRequest,
  type SignupRequest,
  type SignupResponse,
} from '@repo/shared';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  type OnApplicationShutdown,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { IsNull, MoreThan, QueryFailedError, type Repository } from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { TooManyRequestsException } from '../common/exceptions/too-many-requests.exception';
import { AppConfigService } from '../config/app-config.service';
import { terminalConfigured } from '../terminal/terminal-enabled';
import { EmailTokenEntity, RefreshTokenEntity, UserEntity } from '../database/entities';
import { type MailMessage, type MailTransport, mailReady } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { sendMailSafely } from '../mail/send-safely';
import {
  existingAccountTemplate,
  passwordChangedTemplate,
  resetPasswordTemplate,
  verifyEmailTemplate,
} from '../mail/templates/auth-emails';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AdminAuditService } from '../admin/admin-audit.service';
import { SignupGate } from './signup-gate';
import { SignupChecks } from '../edition/ports';
import { type EmailTokenType, issueEmailToken, VERIFY_EMAIL_TTL_MS } from './email-token';
import { type ImpersonationGrant, impersonationKey } from './impersonation';
import { PasswordService } from './password.service';
import { appUrlFor } from './request-app';
import { assertNotSuspended } from './suspension';
import { toSessionUser } from './to-session-user';
import { AccountFeaturesService } from '../features/account-features.service';

type AccountLists = Pick<UserEntity, 'features' | 'featuresOff'>;
import { type IssuedRefreshToken, TokenService } from './token.service';

/** Mandatory verification: an unverified account can't sign in or refresh. */
function assertEmailVerified(user: UserEntity): void {
  if (!user.emailVerifiedAt) {
    throw new ForbiddenException({
      code: 'EMAIL_NOT_VERIFIED',
      message: 'Please verify your email first. We sent you a link.',
    });
  }
}

/** BS2.6: a `next` kept only when it's one of this product's own pages. */
/** An "Open as user" link that's unknown, used, expired or for the other app. */
const invalidImpersonationLink = () =>
  new UnauthorizedException({
    code: 'TOKEN_INVALID',
    message: 'This link is invalid or has expired.',
  });

function returnPathFor(product: AccountProduct, next: string | undefined | null): string | null {
  return next && isReturnPathFor(product, next) ? next : null;
}

/** A dummy hash so login takes about the same time whether or not the email exists (B3.2.2). */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const RESET_PASSWORD_TTL_MS = 60 * 60 * 1000;
/** CHAT-RELIABILITY-PLAN R5: the signup browser's one-time claim on the session, as long as the link is valid. */
const SIGNUP_CLAIM_TTL_SECONDS = VERIFY_EMAIL_TTL_MS / 1000;
const signupClaimKey = (raw: string) =>
  `signup-claim:${createHash('sha256').update(raw).digest('hex')}`;
const signupClaimUserKey = (userId: string) => `signup-claim-user:${userId}`;
const LOGIN_EMAIL_LIMIT = 5;
const LOGIN_EMAIL_WINDOW_SECONDS = 60;
export interface RequestMeta {
  userAgent: string | null;
  ip: string | null;
}

/** `session` is the JSON body (B3's `AuthSession`); `refreshToken.raw` only ever goes in the cookie. */
export interface SessionResult {
  session: AuthSession;
  refreshToken: IssuedRefreshToken;
}

/** OPEN-SOURCE-PLAN OS2.2.3: Forgot password on a self-hosted install with no email set up. */
const OWNER_RESET_WITHOUT_EMAIL =
  "Email isn't set up on this install, so no reset link can be sent. Reset your password on the server instead: the setup guide shows how.";

@Injectable()
export class AuthService implements OnApplicationShutdown {
  /** Emails on their way (`sendTo`), awaited when the process stops so a restart doesn't drop one. */
  private readonly sending = new Set<Promise<void>>();

  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(RefreshTokenEntity)
    private readonly refreshTokens: Repository<RefreshTokenEntity>,
    @InjectRepository(EmailTokenEntity) private readonly emailTokens: Repository<EmailTokenEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly config: AppConfigService,
    private readonly signupChecks: SignupChecks,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly chatPolicy: BuilderChatPolicy,
    private readonly accountFeatures: AccountFeaturesService,
    private readonly gate: SignupGate,
  ) {}

  /** The session's account: its features (the admin's Features page) and, from them, the AI chat. */
  private async sessionUser(user: Parameters<typeof toSessionUser>[0] & AccountLists) {
    const features = await this.accountFeatures.of(user);
    return toSessionUser(
      user,
      features,
      features.includes('builderChat'),
      terminalConfigured(this.config),
    );
  }

  /** Creates the account and emails the verification link. No session: the account can't sign in until the
   * link is opened (`verifyEmail` signs it in). `claim` goes in a cookie: once the link is opened anywhere, it
   * signs this browser in too (`claimSignupSession`). SIGNUP-ABUSE-PLAN: the signup guard runs first (Turnstile,
   * per-network limit, disposable domains, MX), and one inbox is one account (Gmail aliases folded). */
  async signup(
    input: SignupRequest,
    ip: string | null = null,
    product: AccountProduct = 'pages',
  ): Promise<SignupResponse & { claim: string }> {
    await this.gate.assertOpen(product, { setupCode: input.setupCode });
    const clearance = await this.signupChecks.check(input, ip, { product });
    // ORNGBOT-AUTH-PLAN BS2.1: accounts are per product; the same inbox may have one on each.
    const existing = await this.users.findOne({
      where: { emailNormalized: clearance.emailNormalized, product },
    });
    if (existing) {
      return this.signupForExistingAccount(existing, input);
    }

    let user: UserEntity;
    const passwordHash = await this.passwords.hash(input.password);
    try {
      user = await this.gate.create(product, (manager, owner) => {
        const users = manager.getRepository(UserEntity);
        return users.save(
          users.create({
            product,
            email: input.email,
            emailNormalized: clearance.emailNormalized,
            signupIpHash: clearance.ipHash,
            passwordHash,
            name: input.name ?? null,
            // The landing page's description is OrngPages' first build; OrngBot has none.
            pendingPrompt: product === 'pages' ? (input.prompt ?? null) : null,
            signupReturnTo: returnPathFor(product, input.next),
            // OS1.1: a single-owner install's owner needs no email (the check-email page signs them in).
            emailVerifiedAt: owner ? new Date() : null,
          }),
        );
      });
    } catch (error) {
      // Two signups for one inbox at the same moment: the unique index decides.
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        return { email: input.email, claim: randomBytes(32).toString('base64url') };
      }
      throw error;
    }
    await this.signupChecks.afterSignup(user.id, user.email, clearance);
    if (!user.emailVerifiedAt) {
      await this.sendVerificationEmail(user);
    }
    return { email: user.email, claim: await this.issueSignupClaim(user.id) };
  }

  /**
   * SECURITY-FIXES-PLAN SF9.2: sign-up never says an email has an account. The answer looks like any sign-up's (same
   * work, a claim that signs nobody in), and the inbox's owner gets the email instead: the verification link again
   * for an account never verified, otherwise "you already have an account", at most once an hour.
   */
  private async signupForExistingAccount(
    user: UserEntity,
    input: SignupRequest,
  ): Promise<SignupResponse & { claim: string }> {
    // The new account's password hash, so both answers take about as long.
    await this.passwords.hash(input.password);
    if (!user.emailVerifiedAt) {
      await this.resendVerification({ email: user.email, prompt: undefined }, user.product).catch(
        () => undefined,
      );
    } else if (await this.redis.set(`signup-existing:${user.id}`, '1', 'EX', 60 * 60, 'NX')) {
      const app = this.appUrl(user.product);
      const resetUrl = user.passwordHash
        ? `${app}/reset-password?token=${await this.issueEmailToken(user.id, 'RESET_PASSWORD', RESET_PASSWORD_TTL_MS)}`
        : null;
      await this.sendTo(user, {
        subject: 'You already have an account',
        ...existingAccountTemplate(user.product, `${app}/login`, resetUrl),
      });
    }
    return { email: input.email, claim: randomBytes(32).toString('base64url') };
  }

  /** R5.1: only signup issues a claim (it set the password). Resend never does: it's public by email, so a claim
   * there would let anyone who knows an address be signed in once its owner opens the link. */
  private async issueSignupClaim(userId: string): Promise<string> {
    const previous = await this.redis.get(signupClaimUserKey(userId));
    const raw = randomBytes(32).toString('base64url');
    await this.redis
      .multi()
      .del(...(previous ? [previous] : []), signupClaimUserKey(userId))
      .set(signupClaimKey(raw), userId, 'EX', SIGNUP_CLAIM_TTL_SECONDS)
      .set(signupClaimUserKey(userId), signupClaimKey(raw), 'EX', SIGNUP_CLAIM_TTL_SECONDS)
      .exec();
    return raw;
  }

  /** This browser no longer needs its claim (it verified the email itself, or logged out). */
  async discardSignupClaim(raw: string): Promise<void> {
    const userId = await this.redis.getdel(signupClaimKey(raw));
    if (userId) {
      await this.redis.del(signupClaimUserKey(userId));
    }
  }

  /** Also used by Google sign-in (AS8.3), which proves the inbox the way the verification link does. */
  async revokeSignupClaim(userId: string): Promise<void> {
    const key = await this.redis.getdel(signupClaimUserKey(userId));
    if (key) {
      await this.redis.del(key);
    }
  }

  /**
   * R5.2: the browser that signed up, once its email is verified (the link may have been opened in another
   * browser or on another device). Single use. Null while the email isn't verified yet, or for an unknown or
   * spent claim, so the caller answers as an ordinary signed-out refresh.
   */
  async claimSignupSession(
    raw: string,
    meta: RequestMeta,
    product: AccountProduct = 'pages',
  ): Promise<{ result: SessionResult | null; spent: boolean }> {
    const userId = await this.redis.get(signupClaimKey(raw));
    if (!userId) {
      return { result: null, spent: true };
    }
    const user = await this.users.findOne({ where: { id: userId } });
    // BS2.2: a claim only signs in on its own product's app.
    if (user && user.product !== product) {
      return { result: null, spent: false };
    }
    if (!user) {
      await this.revokeSignupClaim(userId);
      return { result: null, spent: true };
    }
    if (!user.emailVerifiedAt) {
      return { result: null, spent: false };
    }
    // Only one caller wins the claim, even with several tabs refreshing at once.
    if ((await this.redis.del(signupClaimKey(raw))) === 0) {
      return { result: null, spent: true };
    }
    await this.redis.del(signupClaimUserKey(userId));
    assertNotSuspended(user);
    return { result: await this.issueSession(user, meta), spent: true };
  }

  async login(
    input: LoginRequest,
    meta: RequestMeta,
    product: AccountProduct = 'pages',
  ): Promise<SessionResult> {
    const emailNormalized = normalizeEmail(input.email);
    await this.assertLoginNotRateLimited(emailNormalized, product);

    const user = await this.users.findOne({ where: { emailNormalized, product } });
    const valid = await this.passwords.verify(user?.passwordHash ?? DUMMY_HASH, input.password);
    if (!user || !valid) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Incorrect email or password.',
      });
    }

    assertNotSuspended(user);
    assertEmailVerified(user);
    if (user.passwordHash && this.passwords.needsRehash(user.passwordHash)) {
      await this.users.update(user.id, { passwordHash: await this.passwords.hash(input.password) });
    }
    await this.revokeSignupClaim(user.id);
    return this.issueSession(user, meta);
  }

  async refresh(
    rawToken: string | undefined,
    meta: RequestMeta,
    product: AccountProduct = 'pages',
  ): Promise<SessionResult> {
    if (!rawToken) {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Not signed in.' });
    }
    // BS2.2: a session belongs to its account's product. One presented by the other app (an OrngBot session made for
    // an OrngPages account before the accounts split) ends here, before it rotates, so the whole family is locked.
    await this.assertSessionProduct(rawToken, product);
    const result = await this.tokens.rotate(rawToken, this.refreshTokens, meta);
    if (!result) {
      throw new UnauthorizedException({
        code: 'TOKEN_INVALID',
        message: 'Your session has expired.',
      });
    }
    const user = await this.users.findOneOrFail({ where: { id: result.userId } });
    assertNotSuspended(user);
    if (!result.impersonationId) {
      assertEmailVerified(user);
    }
    const impersonation = result.impersonationId
      ? await this.impersonationFor(result.impersonationId, result.token.expiresAt)
      : null;
    return {
      session: {
        accessToken: this.tokens.signAccessToken(
          {
            sub: user.id,
            sid: result.token.familyId,
            ...(result.impersonationId ? { imp: result.impersonationId } : {}),
          },
          impersonation ? result.token.expiresAt : undefined,
        ),
        user: await this.sessionUser(user),
        impersonation,
      },
      refreshToken: result.token,
    };
  }

  /**
   * ADMIN-PLAN A4.1: exchanges an "Open as user" link's one-time token for an owner session. It lasts 30 minutes
   * from when the admin opened it (never refreshed past that) and its access tokens carry `imp`, so billing and
   * account routes refuse it and its runs aren't charged.
   */
  /**
   * Trades an "Open as user" link for a session in the app it was opened in. The link works only in the account's own
   * product's app (you, 2026-12-14: OrngBot accounts too, on OrngBot's app); one opened in the other app is refused
   * without being used up, so the right app can still take it. Once taken it's gone, even if a check below fails.
   */
  async startImpersonation(
    rawToken: string,
    meta: RequestMeta,
    product: AccountProduct = 'pages',
  ): Promise<SessionResult> {
    const key = impersonationKey(rawToken);
    const peeked = await this.redis.get(key);
    if (!peeked) throw invalidImpersonationLink();
    const peekedGrant = JSON.parse(peeked) as ImpersonationGrant;
    const owner = await this.users.findOne({ where: { id: peekedGrant.userId } });
    if (!owner || owner.product !== product) throw invalidImpersonationLink();
    const stored = await this.redis.getdel(key);
    if (!stored) throw invalidImpersonationLink();
    const grant = JSON.parse(stored) as ImpersonationGrant;
    const expiresAt = new Date(grant.expiresAt);
    const user = await this.users.findOne({ where: { id: grant.userId } });
    if (!user || user.product !== product || expiresAt.getTime() <= Date.now()) {
      throw invalidImpersonationLink();
    }
    assertNotSuspended(user);
    const family = this.tokens.issueNewFamily();
    await this.refreshTokens.save(
      this.refreshTokens.create({
        userId: user.id,
        familyId: family.familyId,
        tokenHash: family.tokenHash,
        expiresAt,
        userAgent: meta.userAgent,
        ip: meta.ip,
        impersonationId: grant.impersonationId,
      }),
    );
    return {
      session: {
        accessToken: this.tokens.signAccessToken(
          { sub: user.id, sid: family.familyId, imp: grant.impersonationId },
          expiresAt,
        ),
        user: await this.sessionUser(user),
        impersonation: { reason: grant.reason, expiresAt: expiresAt.toISOString() },
      },
      refreshToken: { raw: family.raw, familyId: family.familyId, expiresAt },
    };
  }

  private async impersonationFor(
    impersonationId: string,
    expiresAt: Date,
  ): Promise<{ reason: string; expiresAt: string }> {
    const started = await this.audit.find(impersonationId);
    return { reason: started?.reason ?? '', expiresAt: expiresAt.toISOString() };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) {
      return;
    }
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const existing = await this.refreshTokens.findOne({ where: { tokenHash } });
    if (existing) {
      await this.refreshTokens.update(
        { familyId: existing.familyId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      if (existing.impersonationId && !existing.revokedAt) {
        await this.audit.record({
          action: 'impersonation.end',
          targetType: 'user',
          targetId: existing.userId,
          after: { impersonationId: existing.impersonationId },
        });
      }
    }
  }

  private async assertSessionProduct(rawToken: string, product: AccountProduct): Promise<void> {
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const token = await this.refreshTokens.findOne({
      where: { tokenHash },
      select: { id: true, userId: true, familyId: true },
    });
    if (!token) return;
    const owner = await this.users.findOne({
      where: { id: token.userId },
      select: { id: true, product: true },
    });
    if (owner && owner.product !== product) {
      await this.refreshTokens.update(
        { familyId: token.familyId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      throw new UnauthorizedException({
        code: 'TOKEN_INVALID',
        message: 'Your session has expired.',
      });
    }
  }

  async logoutAll(userId: string): Promise<void> {
    await this.refreshTokens.update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  }

  /**
   * Verifies the email and signs the owner in (the link was only sent to that inbox, so it proves the account the
   * way a password does). Hands back the landing page's description saved at signup, once.
   */
  async verifyEmail(
    rawToken: string,
    meta: RequestMeta,
    product: AccountProduct = 'pages',
  ): Promise<
    SessionResult & { pendingPrompt: string | null; next: string | null; product: AccountProduct }
  > {
    const token = await this.consumeEmailToken(rawToken, 'VERIFY_EMAIL', product);
    const user = await this.users.findOneOrFail({ where: { id: token.userId } });
    assertNotSuspended(user);
    const pendingPrompt = user.pendingPrompt;
    const next = user.signupReturnTo;
    user.emailVerifiedAt ??= new Date();
    user.pendingPrompt = null;
    await this.users.update(user.id, {
      emailVerifiedAt: user.emailVerifiedAt,
      pendingPrompt: null,
      signupReturnTo: null,
    });
    // PRICING-PLAN P1.3: welcome credits (20) wait for a verified email, so throwaway signups get nothing.
    // SIGNUP-ABUSE-PLAN S1.2: and only once per inbox and per signup network.
    await this.signupChecks.onVerified(user.id);
    return { ...(await this.issueSession(user, meta)), pendingPrompt, next, product: user.product };
  }

  /** Public (the account can't sign in yet). Says nothing about whether the email has an account. A newer
   * landing description replaces the saved one. */
  async resendVerification(
    input: ResendVerificationRequest,
    product: AccountProduct = 'pages',
  ): Promise<void> {
    const user = await this.users.findOne({
      where: { emailNormalized: normalizeEmail(input.email), product },
    });
    if (!user || user.emailVerifiedAt) {
      return;
    }
    await this.assertResendAllowed(user.id);
    if (input.prompt || input.next) {
      await this.users.update(user.id, {
        ...(input.prompt ? { pendingPrompt: input.prompt } : {}),
        ...(returnPathFor(product, input.next) ? { signupReturnTo: input.next } : {}),
      });
    }
    await this.sendVerificationEmail(user);
  }

  async forgotPassword(email: string, product: AccountProduct = 'pages'): Promise<void> {
    const user = await this.users.findOne({
      where: { emailNormalized: normalizeEmail(email), product },
    });
    // OPEN-SOURCE-PLAN OS2.2.3: a self-hosted install without email says so rather than promise a link (the one
    // account is the owner's, so there's no one to hide it from).
    if (this.config.get('core').SINGLE_OWNER && !mailReady(this.config.get('mail'))) {
      throw new ConflictException({ code: 'EMAIL_NOT_SET_UP', message: OWNER_RESET_WITHOUT_EMAIL });
    }
    if (!user) {
      return;
    }
    const raw = await this.issueEmailToken(user.id, 'RESET_PASSWORD', RESET_PASSWORD_TTL_MS);
    const rendered = resetPasswordTemplate(
      user.product,
      `${this.appUrl(user.product)}/reset-password?token=${raw}`,
    );
    await this.sendTo(user, { subject: 'Reset your password', ...rendered });
  }

  async resetPassword(
    rawToken: string,
    newPassword: string,
    product: AccountProduct = 'pages',
  ): Promise<void> {
    const token = await this.consumeEmailToken(rawToken, 'RESET_PASSWORD', product);
    const user = await this.users.findOneOrFail({ where: { id: token.userId } });
    await this.users.update(user.id, { passwordHash: await this.passwords.hash(newPassword) });
    await this.logoutAll(user.id);
    await this.revokeSignupClaim(user.id);
    await this.sendTo(user, {
      subject: 'Your password was changed',
      ...passwordChangedTemplate(user.product),
    });
  }

  /** A new session for an account that just proved itself (password, verification link, Google). */
  async issueSession(user: UserEntity, meta: RequestMeta): Promise<SessionResult> {
    const family = this.tokens.issueNewFamily();
    await this.refreshTokens.save(
      this.refreshTokens.create({
        userId: user.id,
        familyId: family.familyId,
        tokenHash: family.tokenHash,
        expiresAt: family.expiresAt,
        userAgent: meta.userAgent,
        ip: meta.ip,
      }),
    );
    return {
      session: {
        accessToken: this.tokens.signAccessToken({ sub: user.id, sid: family.familyId }),
        user: await this.sessionUser(user),
      },
      refreshToken: { raw: family.raw, familyId: family.familyId, expiresAt: family.expiresAt },
    };
  }

  private async sendVerificationEmail(user: UserEntity): Promise<void> {
    const raw = await this.issueEmailToken(user.id, 'VERIFY_EMAIL', VERIFY_EMAIL_TTL_MS);
    const rendered = verifyEmailTemplate(
      user.product,
      `${this.appUrl(user.product)}/verify-email?token=${raw}`,
      // MCP-FIRST-PLAN MF9.2: the own-AI welcome line while the AI chat is off for this account.
      { builderChat: user.product !== 'pages' || (await this.chatPolicy.enabledFor(user)) },
    );
    await this.sendTo(user, { subject: 'Verify your email', ...rendered });
  }

  /** ORNGBOT-AUTH-PLAN BS1.4: the web address of an account's product (its email links' host). */
  appUrl(product: AccountProduct): string {
    return appUrlFor(product, {
      appUrl: this.config.get('core').APP_URL,
      assistantAppUrl: this.config.get('assistant').ASSISTANT_APP_URL,
    });
  }

  /** BS0.7: an account email, sent as OrngBot (same address) to OrngBot accounts. */
  /**
   * Starts an account email and returns at once: a sign-up or a reset never waits on the mail provider (a slow or
   * failing lookup of its address took 3 to 4 seconds before, 2026-11-08). `sendMailSafely` logs a failure; the
   * transport retries a send that never reached the provider. Transports record the message as the send starts.
   */
  async sendTo(
    user: Pick<UserEntity, 'email' | 'product'>,
    message: Omit<MailMessage, 'to'>,
  ): Promise<void> {
    const sending = sendMailSafely(this.mail, {
      ...message,
      to: user.email,
      ...(user.product === 'bot' ? { fromName: this.botSenderName() } : {}),
    }).finally(() => this.sending.delete(sending));
    this.sending.add(sending);
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled(this.sending);
  }

  private botSenderName(): string {
    return this.config.get('mail').MAIL_FROM_NAME_BOT ?? ASSISTANT_PRODUCT_NAME;
  }

  private issueEmailToken(userId: string, type: EmailTokenType, ttlMs: number): Promise<string> {
    return issueEmailToken(this.emailTokens, userId, type, ttlMs);
  }

  /** BS2.1: a link works only on its account's product (each email links to its own app), and stays unused when
   * opened on the other one. */
  private async consumeEmailToken(
    rawToken: string,
    type: EmailTokenType,
    product: AccountProduct,
  ): Promise<EmailTokenEntity> {
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const token = await this.emailTokens.findOne({ where: { tokenHash, type } });
    const owner = token
      ? await this.users.findOne({
          where: { id: token.userId },
          select: { id: true, product: true },
        })
      : null;
    if (
      !token ||
      token.usedAt ||
      token.expiresAt.getTime() < Date.now() ||
      owner?.product !== product
    ) {
      throw new UnauthorizedException({
        code: 'TOKEN_INVALID',
        message: 'This link is invalid or has expired.',
      });
    }
    await this.emailTokens.update(token.id, { usedAt: new Date() });
    return token;
  }

  /** SIGNUP-ABUSE-PLAN S6.3: a cooldown between verification emails, and an hourly cap per account. */
  private async assertResendAllowed(userId: string): Promise<void> {
    const { RESEND_VERIFICATION_COOLDOWN_SECONDS, RESEND_VERIFICATION_MAX_PER_HOUR } =
      this.config.get('auth');
    const latest = await this.emailTokens.findOne({
      where: { userId, type: 'VERIFY_EMAIL' },
      order: { createdAt: 'DESC' },
    });
    if (
      latest &&
      Date.now() - latest.createdAt.getTime() < RESEND_VERIFICATION_COOLDOWN_SECONDS * 1000
    ) {
      throw new TooManyRequestsException({
        code: 'RATE_LIMITED',
        message: 'Please wait a bit before requesting another email.',
      });
    }
    const lastHour = await this.emailTokens.count({
      where: {
        userId,
        type: 'VERIFY_EMAIL',
        createdAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)),
      },
    });
    if (lastHour >= RESEND_VERIFICATION_MAX_PER_HOUR) {
      throw new TooManyRequestsException({
        code: 'RATE_LIMITED',
        message: "You've asked for several emails already. Please try again in an hour.",
      });
    }
  }

  private async assertLoginNotRateLimited(email: string, product: AccountProduct): Promise<void> {
    const key = `auth:login:${product === 'bot' ? 'bot:' : ''}${email}`;
    const attempts = await this.redis.incr(key);
    if (attempts === 1) {
      await this.redis.expire(key, LOGIN_EMAIL_WINDOW_SECONDS);
    }
    if (attempts > LOGIN_EMAIL_LIMIT) {
      throw new TooManyRequestsException({
        code: 'RATE_LIMITED',
        message: 'Too many attempts. Please try again shortly.',
      });
    }
  }
}
