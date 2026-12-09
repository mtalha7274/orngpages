import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CfAccessVerifier } from './cf-access';

const TEAM = 'team.cloudflareaccess.com';
const AUD = 'aud-tag-123';
const NOW = Date.UTC(2026, 9, 3, 12);
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] };

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function token(claims: Record<string, unknown>, kid = 'k1', key = privateKey): string {
  const body = `${part({ alg: 'RS256', kid })}.${part(claims)}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

const valid = { iss: `https://${TEAM}`, aud: [AUD], exp: NOW / 1000 + 300 };
const verifier = () => new CfAccessVerifier(TEAM, AUD, async () => jwks);

describe('CfAccessVerifier (DEPLOY-PLAN H1.13)', () => {
  it('accepts a valid Access token', async () => {
    expect(await verifier().verify(token(valid), NOW)).toBe(true);
  });

  it('rejects a missing, expired, wrong-audience, wrong-issuer or forged token', async () => {
    const v = verifier();
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(await v.verify(undefined, NOW)).toBe(false);
    expect(await v.verify('not.a.jwt', NOW)).toBe(false);
    expect(await v.verify(token({ ...valid, exp: NOW / 1000 - 120 }), NOW)).toBe(false);
    expect(await v.verify(token({ ...valid, aud: ['other'] }), NOW)).toBe(false);
    expect(await v.verify(token({ ...valid, iss: 'https://evil.cloudflareaccess.com' }), NOW)).toBe(
      false,
    );
    expect(await v.verify(token(valid, 'k1', other), NOW)).toBe(false);
    expect(await v.verify(token(valid, 'unknown-kid'), NOW)).toBe(false);
  });

  it('fails closed when the certs endpoint is down', async () => {
    const v = new CfAccessVerifier(TEAM, AUD, async () => {
      throw new Error('offline');
    });
    expect(await v.verify(token(valid), NOW)).toBe(false);
  });
});
