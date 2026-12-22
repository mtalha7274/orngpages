import { describe, expect, it } from 'vitest';
import { emailLink, openedEmailLink } from './email-link';

const REF = 'abcdefghijklmnopqrst';
const SITE = 'https://notes.orng.site';
const link = { token: 'hash_of_token', type: 'recovery' };
const queryOf = (url: string) => Object.fromEntries(new URL(url).searchParams);
const sentTo = (query: Record<string, unknown>) => {
  const url = new URL(openedEmailLink(SITE, REF, query));
  return { host: url.host, back: url.searchParams.get('redirect_to') };
};

describe('a sign-in email’s link on the site’s own address (EB6.6)', () => {
  it('goes on to the site’s Supabase, and back to the page the visitor was on', () => {
    const page = `${SITE}/account?tab=list#photos`;
    expect(openedEmailLink(SITE, REF, queryOf(emailLink(SITE, link, page)))).toBe(
      `https://${REF}.supabase.co/auth/v1/verify?token=hash_of_token&type=recovery&redirect_to=${encodeURIComponent(page)}`,
    );
  });

  it.each([
    '//evil.example/a',
    'https://evil.example/',
    'javascript:alert(1)',
    '/\\\\evil.example',
    '',
  ])('never leads to another site: %s', (to) => {
    expect(sentTo({ ...link, to })).toEqual({ host: `${REF}.supabase.co`, back: `${SITE}/` });
  });

  it('opens the first page when the link isn’t whole, or the site has no backend', () => {
    expect(openedEmailLink(SITE, null, { ...link, to: '/account' })).toBe(`${SITE}/`);
    expect(openedEmailLink(SITE, REF, { to: '/account' })).toBe(`${SITE}/`);
    expect(openedEmailLink(SITE, REF, { ...link, type: 'other' })).toBe(`${SITE}/`);
    expect(openedEmailLink(SITE, REF, { ...link, token: ['a', 'b'] })).toBe(`${SITE}/`);
  });
});
