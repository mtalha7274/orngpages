import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import type { AccountProduct } from '@repo/shared';
import { emailBrandFor, renderEmailLayout } from './base-layout';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export const BOT_CAP_SUBJECT = 'Your bot reached today’s limit';

/**
 * SECURITY-FIXES-PLAN SF8.4: to a bot's owner, the first time in a day the bot reaches its daily spending limit. The
 * popup takes messages until the next day (UTC); the button opens the bot's Settings, where the limit can be raised.
 */
export function botCapEmail(input: {
  botName: string;
  capCredits: number;
  settingsUrl: string;
  /** ORNGBOT-AUTH-PLAN BS3.5: the owner account's product: OrngBot's brand, or OrngPages' for its AI's bots. */
  product?: AccountProduct;
}) {
  return renderEmailLayout({
    brand: emailBrandFor(input.product ?? 'bot'),
    previewText: 'Your bot reached today’s limit and is taking messages instead.',
    heading: 'Your bot reached today’s limit',
    paragraphs: [
      `<strong>${escape(input.botName)}</strong> reached today’s limit of ${input.capCredits.toLocaleString('en-US')} credits and is taking messages instead.`,
      'Visitors can still leave their details, and you get each message as usual. Answers start again tomorrow (UTC), or right away if you raise the limit.',
    ],
    cta: { label: 'Open Settings', url: input.settingsUrl },
    footerNote: `You get this at most once a day for each bot, from ${ASSISTANT_PRODUCT_NAME}.`,
  });
}
