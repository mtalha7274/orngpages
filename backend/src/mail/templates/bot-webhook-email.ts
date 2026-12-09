import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { emailBrandFor, renderEmailLayout } from './base-layout';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export const BOT_WEBHOOK_SUBJECT = 'A webhook stopped sending';

/**
 * ORNGBOT-FEATURES-PLAN BF11.3: to a bot's owner, once, when one of its webhooks failed too many times in a row and
 * was stopped. Leads and conversations stay in the bot; the button opens its Integrations page to fix and resume it.
 */
export function botWebhookEmail(input: { botName: string; url: string; settingsUrl: string }) {
  return renderEmailLayout({
    brand: emailBrandFor('bot'),
    previewText: 'One of your bot’s webhooks kept failing, so it stopped.',
    heading: 'A webhook stopped sending',
    paragraphs: [
      `<strong>${escape(input.botName)}</strong> couldn’t deliver to <strong>${escape(input.url)}</strong> after many tries, so that webhook is stopped.`,
      'Your leads and conversations are all still in your bot. Check the address works, then turn the webhook back on.',
    ],
    cta: { label: 'Open Integrations', url: input.settingsUrl },
    footerNote: `You get this once for each stopped webhook, from ${ASSISTANT_PRODUCT_NAME}.`,
  });
}
