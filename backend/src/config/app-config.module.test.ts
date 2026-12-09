import { describe, expect, it } from 'vitest';
import { assertSeparateAppSender } from './app-config.module';

const OWN = 'OrngPages <hello@notify.orngpages.com>';

describe('assertSeparateAppSender (OFFER-PLAN OF3.11)', () => {
  it('accepts an app sender on a domain of its own', () => {
    expect(() => assertSeparateAppSender(OWN, 'hello@mail.orng.site')).not.toThrow();
    expect(() => assertSeparateAppSender(OWN, 'Apps <hello@mail.orng.site>')).not.toThrow();
  });

  it('refuses an empty or address-less app sender', () => {
    expect(() => assertSeparateAppSender(OWN, undefined)).toThrow(/required/);
    expect(() => assertSeparateAppSender(OWN, '')).toThrow(/required/);
    expect(() => assertSeparateAppSender(OWN, 'hello')).toThrow(/required/);
  });

  it("refuses EMAIL_FROM's domain, a subdomain of it or a parent of it", () => {
    expect(() => assertSeparateAppSender(OWN, 'apps@NOTIFY.orngpages.com')).toThrow(/share/);
    expect(() => assertSeparateAppSender(OWN, 'apps@mail.notify.orngpages.com')).toThrow(/share/);
    expect(() => assertSeparateAppSender(OWN, 'apps@orngpages.com')).toThrow(/share/);
  });
});
