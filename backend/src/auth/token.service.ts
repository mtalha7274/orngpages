import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { AccountProduct } from '@repo/shared';
import type { Response } from 'express';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { IsNull, type Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { AppConfigService } from '../config/app-config.service';
import { RefreshTokenEntity } from '../database/entities';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  /** ADMIN-PLAN A4: set while our team is signed in as this owner (the `admin_actions` row id). */
  imp?: string;
}

/** A just-issued or just-rotated refresh token: the raw value goes in the cookie, never persisted. */
export interface IssuedRefreshToken {
  raw: string;
  familyId: string;
  expiresAt: Date;
}

export const REFRESH_COOKIE_NAME = 'orngpages_rt';
/**
 * ORNGBOT-APP-PLAN, ORNGBOT-AUTH-PLAN BS2.2: OrngBot accounts' refresh cookie. In production each app's cookie is
 * host-only on its own host anyway; locally both run on `localhost` (cookies ignore ports), so a separate name keeps
 * the sessions apart.
 */
export const ASSISTANT_REFRESH_COOKIE_NAME = 'orngbot_rt';

/** The refresh cookie of an account's product. */
export function refreshCookieNameFor(product: AccountProduct): string {
  return product === 'bot' ? ASSISTANT_REFRESH_COOKIE_NAME : REFRESH_COOKIE_NAME;
}

/** The cookies' path: only the auth routes ever see them. */
export const AUTH_COOKIE_PATH = '/api/v1/auth';
/** Presenting an already-rotated token again within this window is a race between tabs, not reuse (B3.1.6). */
const REUSE_GRACE_MS = 10_000;

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  /** `notAfter` caps the token's life (an "Open as user" session never outlives its 30 minutes). */
  signAccessToken(claims: AccessTokenClaims, notAfter?: Date): string {
    const { JWT_ACCESS_SECRET, JWT_ACCESS_TTL } = this.config.get('auth');
    const remaining = notAfter
      ? Math.max(1, Math.floor((notAfter.getTime() - Date.now()) / 1000))
      : null;
    return this.jwt.sign(claims, {
      secret: JWT_ACCESS_SECRET,
      expiresIn:
        remaining !== null && remaining < 15 * 60
          ? remaining
          : (JWT_ACCESS_TTL as JwtSignOptions['expiresIn']),
    });
  }

  /** B14.1.4: tries the current secret first, then `JWT_ACCESS_SECRET_PREVIOUS` (set only during a rotation
   * window) — so tokens issued just before a rotation don't get logged out mid-flight. */
  verifyAccessToken(token: string): AccessTokenClaims {
    const { JWT_ACCESS_SECRET, JWT_ACCESS_SECRET_PREVIOUS } = this.config.get('auth');
    try {
      return this.jwt.verify<AccessTokenClaims>(token, { secret: JWT_ACCESS_SECRET });
    } catch (error) {
      if (!JWT_ACCESS_SECRET_PREVIOUS) {
        throw error;
      }
      return this.jwt.verify<AccessTokenClaims>(token, { secret: JWT_ACCESS_SECRET_PREVIOUS });
    }
  }

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  /** BS2.2: the one place a session cookie is set: the cookie of the account's product. */
  setSessionCookie(res: Response, product: AccountProduct, raw: string): void {
    res.cookie(refreshCookieNameFor(product), raw, this.refreshCookieOptions());
  }

  clearSessionCookie(res: Response, product: AccountProduct): void {
    res.clearCookie(refreshCookieNameFor(product), { path: AUTH_COOKIE_PATH });
  }

  refreshCookieOptions(): {
    httpOnly: true;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge: number;
  } {
    const { COOKIE_SECURE, REFRESH_TOKEN_TTL_DAYS } = this.config.get('auth');
    return {
      httpOnly: true,
      secure: COOKIE_SECURE,
      sameSite: 'lax',
      path: AUTH_COOKIE_PATH,
      maxAge: REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    };
  }

  /** Starts a new token family (signup/login) — not a rotation. */
  issueNewFamily(): IssuedRefreshToken & { tokenHash: string } {
    const raw = randomBytes(32).toString('base64url');
    const { REFRESH_TOKEN_TTL_DAYS } = this.config.get('auth');
    return {
      raw,
      tokenHash: this.hashToken(raw),
      familyId: uuidv7(),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    };
  }

  /**
   * Rotates a presented refresh token (B3.1.4–B3.1.6): looks it up by hash, and
   * - if valid and unrevoked: revokes it, issues + persists a successor, returns the successor
   * - if revoked by its *own* normal rotation (has `replacedById`) and within the grace window: issues
   *   *another* successor in the same family instead of treating it as reuse (two tabs racing to refresh
   *   at once both end up with a valid token)
   * - otherwise if revoked (including by a prior reuse sweep, which never sets `replacedById`) or expired:
   *   revokes the whole family (reuse) and returns null. Requiring `replacedById` here is what stops a
   *   token caught up in an *earlier* family-wide revocation from getting a fresh grace-window pass — a
   *   mass revocation must be a hard lock, not something a well-timed replay can slip through.
   * - if not found: returns null
   */
  async rotate(
    raw: string,
    repo: Repository<RefreshTokenEntity>,
    meta: { userAgent: string | null; ip: string | null },
  ): Promise<{
    userId: string;
    token: IssuedRefreshToken;
    impersonationId: string | null;
  } | null> {
    const tokenHash = this.hashToken(raw);
    const existing = await repo.findOne({ where: { tokenHash } });
    if (!existing) {
      return null;
    }

    if (existing.revokedAt) {
      const withinGrace =
        existing.replacedById !== null &&
        Date.now() - existing.revokedAt.getTime() < REUSE_GRACE_MS;
      if (!withinGrace) {
        this.logger.warn(
          `security.refresh_reuse family=${existing.familyId} user=${existing.userId}`,
        );
        await repo.update(
          { familyId: existing.familyId, revokedAt: IsNull() },
          { revokedAt: new Date() },
        );
        return null;
      }
      // Fall through: within the grace window, issue another successor in the same family.
    } else if (existing.expiresAt.getTime() < Date.now()) {
      return null;
    }

    const next = this.issueNewFamily();
    // ADMIN-PLAN A4.1: an "Open as user" session keeps its original end; rotating never extends it.
    const expiresAt = existing.impersonationId ? existing.expiresAt : next.expiresAt;
    const successor = await repo.save(
      repo.create({
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: next.tokenHash,
        expiresAt,
        userAgent: meta.userAgent,
        ip: meta.ip,
        impersonationId: existing.impersonationId,
      }),
    );
    if (!existing.revokedAt) {
      await repo.update(existing.id, { revokedAt: new Date(), replacedById: successor.id });
    }

    return {
      userId: existing.userId,
      token: { raw: next.raw, familyId: existing.familyId, expiresAt },
      impersonationId: existing.impersonationId,
    };
  }
}
