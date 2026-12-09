import { describe, expect, it } from 'vitest';
import { emailDomain, normalizeEmail } from './index';

describe('normalizeEmail (SIGNUP-ABUSE-PLAN S4.1)', () => {
  it('folds Gmail dots, +tags and googlemail.com into one inbox', () => {
    for (const email of [
      'John.Doe@gmail.com',
      'johndoe+promo@gmail.com',
      'j.o.h.n.d.o.e+a+b@GoogleMail.com',
      '  JOHNDOE@GMAIL.COM ',
    ]) {
      expect(normalizeEmail(email)).toBe('johndoe@gmail.com');
    }
  });

  it('only lowercases other providers (their dot and + rules differ)', () => {
    expect(normalizeEmail('John.Doe+x@Example.com')).toBe('john.doe+x@example.com');
    expect(normalizeEmail('a.b@outlook.com')).not.toBe(normalizeEmail('ab@outlook.com'));
  });

  it('reads the domain after the last @', () => {
    expect(emailDomain('a@b@Mail.Example.com')).toBe('mail.example.com');
  });
});
