import { describe, expect, it } from 'vitest';
import { OWN_AI_WELCOME_LINE, verifyEmailTemplate } from './auth-emails';

const VERIFY_URL = 'https://orngpages.com/verify-email?token=sample';

describe('the first email (MCP-FIRST-PLAN MF9.2)', () => {
  it('is as before while the AI chat is on (the default)', () => {
    const email = verifyEmailTemplate('pages', VERIFY_URL);
    expect(email.text).toContain('Your first site is a sentence away.');
    expect(email.text).not.toContain(OWN_AI_WELCOME_LINE);
    expect(verifyEmailTemplate('pages', VERIFY_URL, { builderChat: true }).html).toBe(email.html);
  });

  it('tells the owner to connect their own AI while the chat is off for them', () => {
    const email = verifyEmailTemplate('pages', VERIFY_URL, { builderChat: false });
    expect(email.text).toContain(OWN_AI_WELCOME_LINE);
    expect(email.text).not.toContain('a sentence away');
    expect(email.text).toContain(VERIFY_URL);
    expect(OWN_AI_WELCOME_LINE).not.toContain('—');
    // MF-U1: our footer line says so too.
    expect(email.html).toContain(
      'websites for small businesses, built with the AI you already use.',
    );
    expect(email.html).not.toContain('built by chatting');
  });

  it("leaves OrngBot's email alone", () => {
    expect(verifyEmailTemplate('bot', VERIFY_URL, { builderChat: false }).html).toBe(
      verifyEmailTemplate('bot', VERIFY_URL).html,
    );
  });
});
