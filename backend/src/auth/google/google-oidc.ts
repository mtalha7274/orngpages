import { createHash, randomBytes } from 'node:crypto';

/**
 * ANALYTICS-SEO-PLAN AS8.3: Google's OpenID Connect authorization code flow, server side, with PKCE, `state` and
 * `nonce`. Scopes `openid email profile` only (not sensitive, so no Google scope review). No Google script on our
 * pages.
 */
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function pkcePair(): PkcePair {
  const verifier = randomToken(48);
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authorizationUrl(
  client: GoogleClient,
  input: { state: string; nonce: string; challenge: string; loginHint?: string; reauth?: boolean },
): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  if (input.loginHint) params.set('login_hint', input.loginHint);
  // AS8.5: deleting an account wants a sign-in that just happened, not a remembered one.
  if (input.reauth) params.set('max_age', '0');
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export interface GoogleIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  /** Seconds since the epoch; present when `max_age` was asked for. */
  authTime: number | null;
}

export class GoogleTokenError extends Error {}

function decodeClaims(idToken: string): Record<string, unknown> {
  const payload = idToken.split('.')[1];
  if (!payload) {
    throw new GoogleTokenError('Malformed ID token');
  }
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    throw new GoogleTokenError('Malformed ID token');
  }
}

/**
 * The ID token's claims, checked. It comes straight from Google's token endpoint over TLS in exchange for our code
 * and client secret, which OpenID Connect (§3.1.3.7) and Google's docs accept in place of checking its signature;
 * issuer, audience, expiry and nonce are still checked.
 */
export function verifyIdTokenClaims(
  idToken: string,
  expected: { clientId: string; nonce: string; now?: number },
): GoogleIdentity {
  const claims = decodeClaims(idToken);
  const now = Math.floor((expected.now ?? Date.now()) / 1000);
  const audience = claims.aud;
  if (!ISSUERS.has(String(claims.iss))) throw new GoogleTokenError('Wrong issuer');
  if (
    Array.isArray(audience) ? !audience.includes(expected.clientId) : audience !== expected.clientId
  ) {
    throw new GoogleTokenError('Wrong audience');
  }
  if (typeof claims.exp !== 'number' || claims.exp < now - 60)
    throw new GoogleTokenError('Expired');
  if (claims.nonce !== expected.nonce) throw new GoogleTokenError('Wrong nonce');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new GoogleTokenError('No subject');
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) {
    throw new GoogleTokenError('No email');
  }
  return {
    subject: claims.sub,
    email: claims.email,
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name:
      typeof claims.name === 'string' && claims.name.trim()
        ? claims.name.trim().slice(0, 80)
        : null,
    authTime: typeof claims.auth_time === 'number' ? claims.auth_time : null,
  };
}

/** Trades the code (with the PKCE verifier) for the ID token. */
export async function exchangeCode(
  client: GoogleClient,
  input: { code: string; verifier: string },
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const response = await fetcher(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: input.code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: input.verifier,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new GoogleTokenError(`Token endpoint answered ${response.status}`);
  }
  const body = (await response.json()) as { id_token?: unknown };
  if (typeof body.id_token !== 'string') {
    throw new GoogleTokenError('No ID token');
  }
  return body.id_token;
}
