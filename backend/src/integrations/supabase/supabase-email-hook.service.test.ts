import { describe, expect, it } from 'vitest';
import { visitorAuthEmail } from '../../mail/templates/visitor-auth-emails';
import { mailsOf, ways } from './supabase-email-hook.service';

const REF = 'abcdefghijklmnopqrst';
const hook = (type: string, data: Record<string, string> = {}, user: Record<string, string> = {}) =>
  ({
    user: { email: 'visitor@example.com', ...user },
    email_data: {
      token: '123456',
      token_hash: 'hash_of_token',
      token_new: '',
      token_hash_new: '',
      redirect_to: 'https://notes.orng.site/account',
      email_action_type: type,
      ...data,
    },
  }) as Parameters<typeof mailsOf>[0];

describe('Supabase’s sign-in emails, sent by us (EB6.3)', () => {
  it('sends what the app asks its visitors for: a link, a code, or both', () => {
    const magic = hook('magiclink');
    const [mail] = mailsOf(magic);
    const link = `https://${REF}.supabase.co/auth/v1/verify?token=hash_of_token&type=magiclink&redirect_to=${encodeURIComponent('https://notes.orng.site/account')}`;
    expect(ways(mail!, ['email-link'], REF, magic)).toEqual({ url: link, code: null });
    expect(ways(mail!, ['email-code', 'google'], REF, magic)).toEqual({
      url: null,
      code: '123456',
    });
    expect(ways(mail!, ['email-code', 'password'], REF, magic)).toEqual({
      url: link,
      code: '123456',
    });
    expect(ways(mail!, null, REF, magic)).toEqual({ url: link, code: '123456' });
    // A new password is chosen on a page: the link opens it, whatever signs people in.
    const forgot = hook('recovery');
    expect(ways(mailsOf(forgot)[0]!, ['email-code'], REF, forgot).url).toContain('type=recovery');
  });

  it('links to the visitor’s own site when we serve it, not to Supabase (EB6.6)', () => {
    const signup = hook('signup', { redirect_to: 'https://notes.orng.site/account?tab=list' });
    const { url } = ways(mailsOf(signup)[0]!, ['password'], REF, signup, 'https://notes.orng.site');
    expect(url).toBe(
      `https://notes.orng.site/_auth/open?token=hash_of_token&type=signup&to=${encodeURIComponent('/account?tab=list')}`,
    );
  });

  it('asks both addresses about a change of address, each with its own token', () => {
    const both = hook(
      'email_change',
      { token_new: '654321', token_hash_new: 'hash_for_current' },
      { new_email: 'new@example.com' },
    );
    expect(mailsOf(both)).toEqual([
      { to: 'visitor@example.com', kind: 'old-email', hash: 'hash_for_current', code: '123456' },
      { to: 'new@example.com', kind: 'new-email', hash: 'hash_of_token', code: '654321' },
    ]);
    expect(mailsOf(hook('email_change', {}, { new_email: 'new@example.com' }))).toEqual([
      { to: 'new@example.com', kind: 'new-email', hash: 'hash_of_token', code: '123456' },
    ]);
  });

  it('tells the old address that it changed, and says nothing for a kind it doesn’t know', () => {
    expect(mailsOf(hook('email_changed_notification', { old_email: 'old@example.com' }))).toEqual([
      { to: 'old@example.com', kind: 'email-changed', hash: '', code: '' },
    ]);
    expect(mailsOf(hook('mfa_factor_enrolled_notification'))).toEqual([]);
  });

  it('says which site wrote, and why (EB6.13)', () => {
    const mail = { appName: 'Notes', url: 'https://notes.orng.site/a', code: null };
    const confirm = visitorAuthEmail({ ...mail, kind: 'confirm', host: 'notes.orng.site' });
    const why = 'You get this email because this address was used on Notes (notes.orng.site).';
    expect(confirm.html).toContain(why);
    expect(confirm.text).toContain(why);
    expect(visitorAuthEmail({ ...mail, kind: 'invite' }).text).toContain(
      'You get this email because someone at Notes invited this address.',
    );
  });

  it('carries the app’s name, and never lets it write markup', () => {
    const { subject, html, text } = visitorAuthEmail({
      kind: 'sign-in',
      appName: 'Ann & <b>Co</b>',
      url: 'https://example.com/a?b=1&c=2',
      code: '123456',
    });
    expect(subject).toBe('Sign in to Ann & <b>Co</b>');
    expect(html).not.toContain('<b>Co</b>');
    expect(html).toContain('123456');
    expect(text).toContain('123456');
    expect(text).toContain('https://example.com/a?b=1&c=2');
  });
});
