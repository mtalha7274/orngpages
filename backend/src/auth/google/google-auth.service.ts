import {
  type AccountProduct,
  ASSISTANT_PRODUCT_NAME,
  AUTH_ERROR_CODES,
  type GoogleSignInError,
  isReturnPathFor,
  normalizeEmail,
  PRODUCT_NAME,
  type SignupSource,
} from '@repo/shared';
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { type DataSource, type EntityManager, QueryFailedError, type Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { UserEntity, UserIdentityEntity } from '../../database/entities';
import { googleLinkedTemplate } from '../../mail/templates/auth-emails';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { SignupChecks } from '../../edition/ports';
import { AuthService, type RequestMeta, type SessionResult } from '../auth.service';
import { SignupGate } from '../signup-gate';
import { appUrlFor } from '../request-app';
import {
  authorizationUrl,
  exchangeCode,
  type GoogleClient,
  type GoogleIdentity,
  pkcePair,
  randomToken,
  verifyIdTokenClaims,
} from './google-oidc';

/** How long a started sign-in may take at Google. */
const PENDING_TTL_SECONDS = 600;
/** AS8.5: a fresh Google sign-in confirms deleting the account for this long. */
const REAUTH_TTL_SECONDS = 600;
const REAUTH_MAX_AGE_SECONDS = 300;

export type GoogleIntent = 'login' | 'signup' | 'reauth';

interface Pending {
  nonce: string;
  verifier: string;
  intent: GoogleIntent;
  /** ORNGBOT-AUTH-PLAN BS2.5: which product's account this signs in to (and where the browser goes back). */
  product: AccountProduct;
  next: string | null;
  /** Reauth only: the signed-in account that asked. */
  userId?: string;
  /** Sign-up only: where the visitor came from (`SignupSourceSchema`), for the sign-up hook. */
  source?: SignupSource;
}

const pendingKey = (state: string) => `google-oauth:${state}`;
const hostOf = (url: string) => new URL(url).host;
export const googleReauthKey = (userId: string) => `google-reauth:${userId}`;

/** A failed Google sign-in, as the code the login page explains (`GOOGLE_SIGN_IN_ERRORS`). */
export class GoogleSignInFailure extends Error {
  constructor(
    readonly code: GoogleSignInError,
    readonly intent: GoogleIntent = 'login',
    readonly product: AccountProduct = 'pages',
  ) {
    super(code);
  }
}

export type GoogleOutcome =
  | {
      kind: 'session';
      session: SessionResult;
      isNew: boolean;
      next: string | null;
      product: AccountProduct;
    }
  | { kind: 'reauth'; next: string | null; product: AccountProduct };

/** Only our own pages: a path, not `//host` or a full address (the frontend checks again, `next-path.ts`). OrngBot's
 * are limited to its own list (BS2.6). */
function safeNext(value: string | undefined | null, product: AccountProduct): string | null {
  if (!value) return null;
  if (product === 'bot') {
    const path = value.split('?')[0] ?? '';
    return isReturnPathFor('bot', path) ? value.slice(0, 500) : null;
  }
  return value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\') &&
    value.length <= 500
    ? value
    : null;
}

/**
 * ANALYTICS-SEO-PLAN AS8.3 (§4.5): Sign in with Google. Who it is: the Google account's `sub` in `user_identities`;
 * the first time, the account with that email. A verified account gets Google linked (and an email saying so); an
 * unverified one is taken over, since Google has just proved who owns the inbox (AS0.7); a new one is created
 * verified, with welcome credits through the usual policy.
 */
@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);

  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(UserIdentityEntity)
    private readonly identities: Repository<UserIdentityEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: AppConfigService,
    private readonly auth: AuthService,
    private readonly signupChecks: SignupChecks,
    private readonly gate: SignupGate,
  ) {}

  /** BS2.5: one redirect address per product, on that product's own host (Caddy sends OrngBot's `/api/*` to the
   * api), so the callback sets the cookie on the right host. Both are registered in Google Cloud (BS-U1). OrngBot
   * has its own client when `GOOGLE_OAUTH_BOT_*` is set, else it shares OrngPages'. */
  client(product: AccountProduct = 'pages'): GoogleClient | null {
    const auth = this.config.get('auth');
    const own =
      product === 'bot' && auth.GOOGLE_OAUTH_BOT_CLIENT_ID && auth.GOOGLE_OAUTH_BOT_CLIENT_SECRET;
    const clientId = own ? auth.GOOGLE_OAUTH_BOT_CLIENT_ID : auth.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = own
      ? auth.GOOGLE_OAUTH_BOT_CLIENT_SECRET
      : auth.GOOGLE_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return null;
    }
    return {
      clientId,
      clientSecret,
      redirectUri: `${this.appUrl(product)}/api/v1/auth/google/callback`,
    };
  }

  /** The web address of a product's app. */
  appUrl(product: AccountProduct): string {
    return appUrlFor(product, {
      appUrl: this.config.get('core').APP_URL,
      assistantAppUrl: this.config.get('assistant').ASSISTANT_APP_URL,
    });
  }

  /** Where to send the browser: Google's sign-in, with this attempt's state, nonce and PKCE held for 10 minutes. */
  async start(input: {
    intent: GoogleIntent;
    product?: AccountProduct;
    next?: string | null;
    userId?: string;
    loginHint?: string;
    source?: SignupSource;
  }): Promise<string> {
    const product = input.product ?? 'pages';
    const client = this.client(product);
    if (!client) {
      throw new GoogleSignInFailure('failed', input.intent, product);
    }
    const state = randomToken();
    const nonce = randomToken();
    const pkce = pkcePair();
    const pending: Pending = {
      nonce,
      verifier: pkce.verifier,
      intent: input.intent,
      product,
      next: safeNext(input.next, product),
      userId: input.userId,
      source: input.intent === 'reauth' ? undefined : input.source,
    };
    await this.redis.set(pendingKey(state), JSON.stringify(pending), 'EX', PENDING_TTL_SECONDS);
    return authorizationUrl(client, {
      state,
      nonce,
      challenge: pkce.challenge,
      loginHint: input.loginHint,
      reauth: input.intent === 'reauth',
    });
  }

  /** Google sent the browser back. `state` is single use: an old or replayed callback is refused. */
  /**
   * `host`: the host the callback reached (BS2.5). A cookie can only be set for that host, so a callback for one
   * product that arrives on the other product's app is refused; any other host (the api's own, in development) is
   * fine. `requestProduct`: the product the callback's host belongs to, for the error page when the state is gone.
   */
  async callback(
    input: { code?: string; state?: string; error?: string; host?: string | null },
    meta: RequestMeta,
    fetcher: typeof fetch = fetch,
  ): Promise<GoogleOutcome> {
    const raw = input.state ? await this.redis.getdel(pendingKey(input.state)) : null;
    const pending = raw ? ({ product: 'pages', ...JSON.parse(raw) } as Pending) : null;
    if (!pending) {
      throw new GoogleSignInFailure(
        input.error ? 'cancelled' : 'expired',
        'login',
        this.productOfHost(input.host) ?? 'pages',
      );
    }
    const product = pending.product;
    const fail = (code: GoogleSignInError) =>
      new GoogleSignInFailure(code, pending.intent, product);
    const hostProduct = this.productOfHost(input.host);
    if (hostProduct && hostProduct !== product) {
      throw fail('failed');
    }
    if (input.error || !input.code) {
      throw fail('cancelled');
    }
    const client = this.client(product);
    if (!client) {
      throw fail('failed');
    }
    let identity: GoogleIdentity;
    try {
      const idToken = await exchangeCode(
        client,
        { code: input.code, verifier: pending.verifier },
        fetcher,
      );
      identity = verifyIdTokenClaims(idToken, { clientId: client.clientId, nonce: pending.nonce });
    } catch (error) {
      this.logger.warn(
        `google.callback_failed error=${error instanceof Error ? error.message : String(error)}`,
      );
      throw fail('failed');
    }
    if (!identity.emailVerified) {
      throw fail('unverified');
    }
    if (pending.intent === 'reauth') {
      return this.reauth(pending, identity);
    }
    const { user, isNew } = await this.findOrCreate(
      identity,
      meta,
      pending.intent,
      product,
      pending.source,
    );
    if (user.suspendedAt) {
      throw fail('suspended');
    }
    return {
      kind: 'session',
      session: await this.auth.issueSession(user, meta),
      isNew,
      next: pending.next,
      product,
    };
  }

  /** Which product's app a host is, if it's one of them. */
  private productOfHost(host: string | null | undefined): AccountProduct | null {
    if (!host) return null;
    if (host === hostOf(this.appUrl('bot'))) return 'bot';
    if (host === hostOf(this.appUrl('pages'))) return 'pages';
    return null;
  }

  /** AS8.5: the signed-in owner signed in with Google again just now: deleting the account is confirmed. */
  private async reauth(pending: Pending, identity: GoogleIdentity): Promise<GoogleOutcome> {
    const linked = await this.identities.findOne({
      where: { provider: 'google', subject: identity.subject, product: pending.product },
    });
    const fresh =
      identity.authTime !== null && Date.now() / 1000 - identity.authTime <= REAUTH_MAX_AGE_SECONDS;
    if (!pending.userId || linked?.userId !== pending.userId || !fresh) {
      throw new GoogleSignInFailure('failed', 'reauth', pending.product);
    }
    await this.redis.set(googleReauthKey(pending.userId), '1', 'EX', REAUTH_TTL_SECONDS);
    return { kind: 'reauth', next: pending.next, product: pending.product };
  }

  /** BS2.1: within one product. The same Google account may sign in to an OrngPages account and to an unrelated
   * OrngBot account; each product has its own identity row. */
  private async findOrCreate(
    identity: GoogleIdentity,
    meta: RequestMeta,
    intent: GoogleIntent,
    product: AccountProduct,
    source?: SignupSource,
  ): Promise<{ user: UserEntity; isNew: boolean }> {
    const linked = await this.identities.findOne({
      where: { provider: 'google', subject: identity.subject, product },
    });
    if (linked) {
      await this.identities.update(linked.id, { lastUsedAt: new Date(), email: identity.email });
      return {
        user: await this.users.findOneOrFail({ where: { id: linked.userId } }),
        isNew: false,
      };
    }
    const emailNormalized = normalizeEmail(identity.email);
    const existing = await this.users.findOne({ where: { emailNormalized, product } });
    if (existing) {
      if (existing.suspendedAt) {
        throw new GoogleSignInFailure('suspended', intent, product);
      }
      const other = await this.identities.findOne({
        where: { userId: existing.id, provider: 'google' },
      });
      if (other) {
        // That account is already linked to a different Google account (whose email changed to this one).
        throw new GoogleSignInFailure('linked_elsewhere', intent, product);
      }
      if (existing.emailVerifiedAt) {
        await this.link(existing.id, identity, product);
        await this.auth.sendTo(existing, {
          subject: `Google sign-in was added to your ${product === 'bot' ? ASSISTANT_PRODUCT_NAME : PRODUCT_NAME} account`,
          ...googleLinkedTemplate(product, identity.email),
        });
        return { user: existing, isNew: false };
      }
      // AS0.7: someone signed up with this inbox and never opened the link. Google has just proved who owns it, so
      // that unproven password and any sessions or sign-up claim end here.
      await this.users.update(existing.id, {
        passwordHash: null,
        emailVerifiedAt: new Date(),
        pendingPrompt: null,
        signupReturnTo: null,
        name: existing.name ?? identity.name,
      });
      await this.auth.logoutAll(existing.id);
      await this.auth.revokeSignupClaim(existing.id);
      await this.link(existing.id, identity, product);
      await this.signupChecks.onVerified(existing.id);
      return { user: await this.users.findOneOrFail({ where: { id: existing.id } }), isNew: true };
    }
    return this.create(identity, emailNormalized, meta, intent, product, source);
  }

  private async create(
    identity: GoogleIdentity,
    emailNormalized: string,
    meta: RequestMeta,
    intent: GoogleIntent,
    product: AccountProduct,
    source?: SignupSource,
  ): Promise<{ user: UserEntity; isNew: boolean }> {
    let clearance;
    try {
      await this.gate.assertOpen(product, { via: 'google' });
      clearance = await this.signupChecks.check({ email: identity.email }, meta.ip, {
        provenInbox: true,
        product,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        const code = (error.getResponse() as { code?: string }).code;
        throw new GoogleSignInFailure(
          code === AUTH_ERROR_CODES.SIGNUP_CLOSED
            ? 'signup_closed'
            : code === AUTH_ERROR_CODES.SETUP_CODE_INVALID
              ? 'setup_code'
              : code === 'EMAIL_DISPOSABLE'
                ? 'disposable'
                : code === 'SIGNUP_RATE_LIMITED'
                  ? 'rate_limited'
                  : 'failed',
          intent,
          product,
        );
      }
      throw error;
    }
    let user: UserEntity;
    try {
      const insert = async (manager: EntityManager) => {
        const created = await manager.getRepository(UserEntity).save(
          manager.getRepository(UserEntity).create({
            product,
            email: identity.email,
            emailNormalized,
            signupIpHash: clearance.ipHash,
            passwordHash: null,
            name: identity.name,
            emailVerifiedAt: new Date(),
          }),
        );
        await manager.getRepository(UserIdentityEntity).save(
          manager.getRepository(UserIdentityEntity).create({
            userId: created.id,
            product,
            provider: 'google',
            subject: identity.subject,
            email: identity.email,
          }),
        );
        return created;
      };
      // OS1.1: a single-owner install takes its one account under the owner lock (Google has proved the inbox).
      user = this.gate.singleOwner
        ? await this.gate.create(product, insert)
        : await this.dataSource.transaction(insert);
    } catch (error) {
      if (error instanceof HttpException) {
        throw new GoogleSignInFailure('signup_closed', intent, product);
      }
      // Two tabs finishing at once: the other one made the account; use it.
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505'
      ) {
        return this.findOrCreate(identity, meta, intent, product);
      }
      throw error;
    }
    await this.signupChecks.afterSignup(user.id, user.email, clearance, source);
    await this.signupChecks.onVerified(user.id);
    return { user, isNew: true };
  }

  private async link(
    userId: string,
    identity: GoogleIdentity,
    product: AccountProduct,
  ): Promise<void> {
    await this.identities.save(
      this.identities.create({
        userId,
        product,
        provider: 'google',
        subject: identity.subject,
        email: identity.email,
      }),
    );
  }
}
