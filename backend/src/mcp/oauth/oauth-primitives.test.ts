import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isKnownApp } from './oauth.service';
import { isValidChallenge, verifyPkce } from './pkce';
import { redirectUriMatches, redirectUriRefusal } from './redirect-uri';
import { hashToken, looksLike, newToken, TOKEN_PREFIX } from './tokens';

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');

describe('PKCE (MCP-SERVER-PLAN 4.2)', () => {
  it('accepts the S256 pair from RFC 7636 appendix B', () => {
    expect(CHALLENGE).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(isValidChallenge(CHALLENGE, 'S256')).toBe(true);
    expect(verifyPkce(VERIFIER, CHALLENGE)).toBe(true);
  });

  it('refuses plain, a missing method and malformed challenges', () => {
    expect(isValidChallenge(CHALLENGE, 'plain')).toBe(false);
    expect(isValidChallenge(CHALLENGE, undefined)).toBe(false);
    expect(isValidChallenge('short', 'S256')).toBe(false);
    expect(isValidChallenge(`${CHALLENGE}=`, 'S256')).toBe(false);
  });

  it('refuses a wrong, short, long or missing verifier', () => {
    expect(verifyPkce(`${VERIFIER.slice(0, -1)}A`, CHALLENGE)).toBe(false);
    expect(verifyPkce(VERIFIER.slice(0, 42), CHALLENGE)).toBe(false);
    expect(verifyPkce('a'.repeat(129), CHALLENGE)).toBe(false);
    expect(verifyPkce(undefined, CHALLENGE)).toBe(false);
    expect(verifyPkce(CHALLENGE, CHALLENGE)).toBe(false);
  });
});

describe('redirect URIs (MCP-SERVER-PLAN 4.2)', () => {
  it.each([
    'https://claude.ai/api/mcp/auth_callback',
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'http://localhost:8787/callback',
    'http://127.0.0.1:33418',
    'http://[::1]:5000/cb',
    'http://orngpages.localhost/connect/orngbot/callback',
    'cursor://anysphere.cursor-mcp/oauth/callback',
    'com.example.app:/oauth',
  ])('lets an app register %s', (uri) => {
    expect(redirectUriRefusal(uri)).toBeNull();
  });

  it.each([
    'http://evil.example/callback',
    'http://localhost.evil.example/cb',
    'http://evil.localhost.example/cb',
    'https://claude.ai/cb#frag',
    'https://user:pass@claude.ai/cb',
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'not a url',
    'https://claude.ai/cb\nSet-Cookie: x',
  ])('refuses to register %s', (uri) => {
    expect(redirectUriRefusal(uri)).not.toBeNull();
  });

  const registered = [
    'https://claude.ai/api/mcp/auth_callback',
    'http://localhost:1234/callback',
    'cursor://anysphere.cursor-mcp/oauth/callback',
  ];

  it('matches exactly, and loopback on any port with the same path', () => {
    expect(redirectUriMatches(registered, 'https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(redirectUriMatches(registered, 'cursor://anysphere.cursor-mcp/oauth/callback')).toBe(
      true,
    );
    expect(redirectUriMatches(registered, 'http://localhost:51544/callback')).toBe(true);
    expect(redirectUriMatches(registered, 'http://127.0.0.1:51544/callback')).toBe(true);
  });

  it.each([
    'https://claude.ai/api/mcp/auth_callback/',
    'https://claude.ai/api/mcp/auth_callback?x=1',
    'https://claude.ai.evil.example/api/mcp/auth_callback',
    'https://CLAUDE.ai/api/mcp/auth_callback#',
    'http://localhost:51544/other',
    'http://localhost:51544/callback?next=https://evil.example',
    'https://evil.example/callback',
    'cursor://anysphere.cursor-mcp/oauth/other',
  ])('refuses %s', (uri) => {
    expect(redirectUriMatches(registered, uri)).toBe(false);
  });
});

describe('tokens (MCP-SERVER-PLAN 4.2)', () => {
  it('are random, prefixed and stored only as a 32-byte hash', () => {
    const a = newToken('access');
    const b = newToken('access');
    expect(a).not.toBe(b);
    expect(a.startsWith(TOKEN_PREFIX.access)).toBe(true);
    expect(looksLike(a, 'access')).toBe(true);
    expect(looksLike(a, 'refresh')).toBe(false);
    expect(hashToken(a)).toHaveLength(32);
    expect(hashToken(a).equals(hashToken(a))).toBe(true);
    expect(hashToken(a).toString('hex')).not.toContain(a.slice(7));
  });

  it('refuses junk by its shape', () => {
    expect(looksLike('opm_at_short', 'access')).toBe(false);
    expect(looksLike(`opm_at_${'a'.repeat(43)}!`, 'access')).toBe(false);
    expect(looksLike(undefined, 'access')).toBe(false);
    expect(looksLike('eyJhbGciOiJIUzI1NiJ9.e30.x', 'access')).toBe(false);
  });
});

describe('known apps on the consent page (MC12.8, MCP-FIRST-PLAN MF3.6)', () => {
  it("takes Antigravity's return address, and shows it as known", () => {
    const callback = 'https://antigravity.google/oauth-callback';
    expect(redirectUriRefusal(callback)).toBeNull();
    expect(redirectUriMatches([callback], callback)).toBe(true);
    expect(isKnownApp('https://example.com/client.json', new URL(callback).host)).toBe(true);
  });

  it('still knows Claude, ChatGPT and VS Code, and nobody else by default', () => {
    expect(isKnownApp('x', 'claude.ai')).toBe(true);
    expect(isKnownApp('https://chatgpt.com/oauth/abc_1/client.json', 'example.com')).toBe(true);
    expect(isKnownApp('x', 'vscode.dev')).toBe(true);
    expect(isKnownApp('x', 'antigravity.google.evil.com')).toBe(false);
    expect(isKnownApp('x', 'localhost:43123')).toBe(false);
  });
});
