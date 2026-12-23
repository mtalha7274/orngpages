import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { createPublicKey, type JsonWebKeyInput, type KeyObject, verify } from 'node:crypto';

/** Cloudflare Access signs every request it lets through to the admin with this header (RS256 JWT). */
export const CF_ACCESS_HEADER = 'cf-access-jwt-assertion';
const JWKS_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_S = 60;

type AccessJwk = JsonWebKeyInput['key'] & { kid: string };

/**
 * DEPLOY-PLAN H1.13: the admin API checks the Access token itself, so a request that reaches the origin without
 * passing Cloudflare Access (H1.12) is refused even if the edge is misconfigured. This sits in front of the admin's
 * own sign-in; it doesn't replace it.
 */
export class CfAccessVerifier {
  private readonly logger = new Logger(CfAccessVerifier.name);
  private readonly issuer: string;
  private keys: { byKid: Map<string, KeyObject>; fetchedAt: number } | null = null;

  constructor(
    teamDomain: string,
    private readonly audience: string,
    private readonly fetchJson: (url: string) => Promise<unknown> = async (url) =>
      (await fetch(url, { signal: AbortSignal.timeout(5_000) })).json(),
  ) {
    this.issuer = `https://${teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  }

  /** True when `token` is a valid, unexpired Access token for this application. Never throws. */
  async verify(token: string | undefined, now = Date.now()): Promise<boolean> {
    try {
      const [headerPart, payloadPart, signaturePart] = (token ?? '').split('.');
      if (!headerPart || !payloadPart || !signaturePart) {
        return false;
      }
      const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString()) as {
        alg?: string;
        kid?: string;
      };
      if (header.alg !== 'RS256' || !header.kid) {
        return false;
      }
      const key = await this.key(header.kid, now);
      if (
        !key ||
        !verify(
          'RSA-SHA256',
          Buffer.from(`${headerPart}.${payloadPart}`),
          key,
          Buffer.from(signaturePart, 'base64url'),
        )
      ) {
        return false;
      }
      const claims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString()) as {
        iss?: string;
        aud?: string | string[];
        exp?: number;
        nbf?: number;
      };
      const seconds = now / 1000;
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      return (
        claims.iss === this.issuer &&
        audiences.includes(this.audience) &&
        typeof claims.exp === 'number' &&
        claims.exp + CLOCK_SKEW_S > seconds &&
        (claims.nbf === undefined || claims.nbf - CLOCK_SKEW_S <= seconds)
      );
    } catch {
      return false;
    }
  }

  /** Express middleware for the admin API prefix: 403 without a valid Access token (the admin asks to reload on this
   * code: its sign-in at Cloudflare ended). */
  middleware() {
    return async (req: Request, res: Response, next: NextFunction) => {
      const header = req.headers[CF_ACCESS_HEADER];
      if (await this.verify(Array.isArray(header) ? header[0] : header)) {
        next();
        return;
      }
      res.status(403).json({ code: 'ACCESS_REQUIRED', message: 'Cloudflare Access required.' });
    };
  }

  /** The signing key by id. Keys are cached for an hour; an unknown kid refetches (Access rotates its keys). */
  private async key(kid: string, now: number): Promise<KeyObject | undefined> {
    const fresh = this.keys && now - this.keys.fetchedAt < JWKS_TTL_MS;
    if (!fresh || !this.keys?.byKid.has(kid)) {
      // Refetch at most once a minute on an unknown kid, so forged kids can't hammer the certs endpoint.
      if (!fresh || now - this.keys!.fetchedAt > 60_000) {
        await this.refresh(now);
      }
    }
    return this.keys?.byKid.get(kid);
  }

  private async refresh(now: number): Promise<void> {
    try {
      const body = (await this.fetchJson(`${this.issuer}/cdn-cgi/access/certs`)) as {
        keys?: AccessJwk[];
      };
      const byKid = new Map<string, KeyObject>();
      for (const jwk of body.keys ?? []) {
        byKid.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
      }
      this.keys = { byKid, fetchedAt: now };
    } catch (error) {
      this.logger.error(
        `cf_access.jwks_failed ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
