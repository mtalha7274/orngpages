import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { open, parseMasterKeys, seal, secretHint } from './site-secrets.crypto';

const v1 = randomBytes(32).toString('base64');
const v2 = randomBytes(32).toString('base64');
const PROJECT = '0190a1b2-0000-7000-8000-000000000001';
const OTHER = '0190a1b2-0000-7000-8000-000000000002';
// AES-GCM's tag check failing: OpenSSL 3 (Node's own builds, CI, production) says "unable to authenticate data",
// OpenSSL 4 (Homebrew's Node) says "bad decrypt".
const AUTH_FAILED = /unable to authenticate data|bad decrypt/;

describe('site secrets crypto (DY4.1, DY4.7)', () => {
  const master = parseMasterKeys(`v1:${v1},v2:${v2}`, 'v2')!;

  it('round-trips with the current key', () => {
    const sealed = seal(master, PROJECT, 'stripe_key', 'rk_live_abcdef1234567890'); // gitleaks:allow (a made-up test value)
    expect(sealed.keyVersion).toBe('v2');
    expect(sealed.ciphertext.toString('utf8')).not.toContain('rk_live');
    expect(open(master, PROJECT, 'stripe_key', sealed)).toBe('rk_live_abcdef1234567890'); // gitleaks:allow (a made-up test value)
  });

  it('refuses a value moved to another site or name (AAD)', () => {
    const sealed = seal(master, PROJECT, 'stripe_key', 'rk_live_abcdef1234567890'); // gitleaks:allow (a made-up test value)
    expect(() => open(master, OTHER, 'stripe_key', sealed)).toThrow(AUTH_FAILED);
    expect(() => open(master, PROJECT, 'stripe_webhook_secret', sealed)).toThrow(AUTH_FAILED);
  });

  it('refuses a relabelled key version and an unknown one', () => {
    const sealed = seal(master, PROJECT, 'stripe_key', 'rk_live_abcdef1234567890'); // gitleaks:allow (a made-up test value)
    expect(() => open(master, PROJECT, 'stripe_key', { ...sealed, keyVersion: 'v1' })).toThrow(
      AUTH_FAILED,
    );
    const withoutV2 = parseMasterKeys(`v1:${v1}`, 'v1')!;
    expect(() => open(withoutV2, PROJECT, 'stripe_key', sealed)).toThrow('No master key v2');
  });

  it('refuses a tampered ciphertext', () => {
    const sealed = seal(master, PROJECT, 'stripe_key', 'rk_live_abcdef1234567890'); // gitleaks:allow (a made-up test value)
    sealed.ciphertext[0]! ^= 1;
    expect(() => open(master, PROJECT, 'stripe_key', sealed)).toThrow(AUTH_FAILED);
  });

  it('checks the master keys at startup', () => {
    expect(parseMasterKeys('', undefined)).toBeNull();
    expect(() => parseMasterKeys('v1:abc', 'v1')).toThrow('32 bytes');
    expect(() => parseMasterKeys(`v1:${v1}`, 'v3')).toThrow('SITE_SECRETS_CURRENT');
    expect(() => parseMasterKeys(`key:${v1}`, undefined)).toThrow('v<number>');
    expect(parseMasterKeys(`v1:${v1},v2:${v2}`, undefined)!.current).toBe('v2');
  });

  it('hints show the kind and last four characters only', () => {
    expect(secretHint('rk_live_51Habcdefgh4f2a')).toBe('rk_live_••••4f2a'); // gitleaks:allow (a made-up test value)
    expect(secretHint('whsec_abcdefghijkl9xyz')).toBe('whsec_••••9xyz');
  });
});
