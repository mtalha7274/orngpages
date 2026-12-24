import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { withProductSender } from './mail-transport';

const message = { to: 'owner@example.com', subject: 'Hi', html: '<p>hi</p>', text: 'hi' };

describe('withProductSender (ORNGBOT-REBRAND-PLAN BR1.3)', () => {
  it("leaves OrngPages' email alone", () => {
    expect(
      withProductSender({ ...message, product: 'pages' }, { ASSISTANT_EMAIL_FROM: 'x@y.z' }),
    ).toEqual({
      ...message,
      product: 'pages',
    });
    expect(withProductSender(message, { ASSISTANT_EMAIL_FROM: 'x@y.z' })).toEqual(message);
  });

  it('sends answers to our own emails to SUPPORT_EMAIL, never those to an app’s', () => {
    const mail = { SUPPORT_EMAIL: 'support@example.com' };
    expect(withProductSender(message, mail).replyTo).toBe('support@example.com');
    expect(withProductSender({ ...message, replyTo: 'lead@b.c' }, mail).replyTo).toBe('lead@b.c');
    expect(withProductSender({ ...message, from: 'app@mail.b.c' }, mail).replyTo).toBeUndefined();
  });

  it("sends a bot account's email from the bot product's own address, with its Reply-To", () => {
    expect(
      withProductSender(
        { ...message, product: 'bot' },
        {
          ASSISTANT_EMAIL_FROM: 'Kybot <hello@notify.kybot.dev>',
          ASSISTANT_EMAIL_REPLY_TO: 'support@kybot.dev',
        },
      ),
    ).toMatchObject({
      from: 'Kybot <hello@notify.kybot.dev>',
      replyTo: 'support@kybot.dev',
    });
  });

  it("without its own address: EMAIL_FROM's address under the bot product's name", () => {
    const sent = withProductSender({ ...message, product: 'bot' }, {});
    expect(sent.from).toBeUndefined();
    expect(sent.fromName).toBe(ASSISTANT_PRODUCT_NAME);
    expect(
      withProductSender({ ...message, product: 'bot' }, { MAIL_FROM_NAME_BOT: 'Team' }).fromName,
    ).toBe('Team');
  });

  it('keeps what the caller set', () => {
    expect(
      withProductSender(
        { ...message, product: 'bot', from: 'a@b.c', fromName: 'Billing', replyTo: 'r@b.c' },
        { ASSISTANT_EMAIL_FROM: 'x@y.z', ASSISTANT_EMAIL_REPLY_TO: 'q@y.z' },
      ),
    ).toMatchObject({ from: 'a@b.c', fromName: 'Billing', replyTo: 'r@b.c' });
  });
});
