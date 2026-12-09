import { describe, expect, it } from 'vitest';
import { authorizationUrl, GoogleTokenError, pkcePair, verifyIdTokenClaims } from './google-oidc';

const client = {
  clientId: 'client-1',
  clientSecret: 's',
  redirectUri: 'https://app.test/api/v1/auth/google/callback',
};
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (claims: object) => `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`;
const now = Date.UTC(2026, 9, 24, 12);
const good = {
  iss: 'https://accounts.google.com',
  aud: 'client-1',
  exp: now / 1000 + 600,
  nonce: 'n-1',
  sub: '1234',
  email: 'ana@gmail.com',
  email_verified: true,
  name: 'Ana',
};

describe('verifyIdTokenClaims', () => {
  it('accepts a good token', () => {
    expect(
      verifyIdTokenClaims(token(good), { clientId: 'client-1', nonce: 'n-1', now }),
    ).toMatchObject({
      subject: '1234',
      email: 'ana@gmail.com',
      emailVerified: true,
      name: 'Ana',
    });
  });

  it.each([
    ['issuer', { iss: 'https://evil.example' }],
    ['audience', { aud: 'someone-else' }],
    ['expiry', { exp: now / 1000 - 3600 }],
    ['nonce', { nonce: 'replayed' }],
    ['subject', { sub: '' }],
  ])('refuses a wrong %s', (_, change) => {
    expect(() =>
      verifyIdTokenClaims(token({ ...good, ...change }), {
        clientId: 'client-1',
        nonce: 'n-1',
        now,
      }),
    ).toThrow(GoogleTokenError);
  });

  it('reads an unverified email as unverified', () => {
    expect(
      verifyIdTokenClaims(token({ ...good, email_verified: false }), {
        clientId: 'client-1',
        nonce: 'n-1',
        now,
      }).emailVerified,
    ).toBe(false);
  });
});

describe('authorizationUrl', () => {
  it('asks for the plain scopes with PKCE, and a fresh sign-in for reauth', () => {
    const pkce = pkcePair();
    const url = new URL(
      authorizationUrl(client, { state: 's', nonce: 'n', challenge: pkce.challenge, reauth: true }),
    );
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('max_age')).toBe('0');
    expect(pkce.challenge).not.toBe(pkce.verifier);
  });
});
