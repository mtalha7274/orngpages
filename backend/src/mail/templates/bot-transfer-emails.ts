import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { ORNGBOT_EMAIL_BRAND, renderEmailLayout } from './base-layout';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/** ORNGBOT-APP-PLAN BA16.5: an invitation to take over someone's OrngBot bot. */
export function botTransferInvitationEmail(bot: string, sender: string, url: string) {
  return renderEmailLayout({
    brand: ORNGBOT_EMAIL_BRAND,
    previewText: `${sender} wants to move a ${ASSISTANT_PRODUCT_NAME} bot to your account.`,
    heading: 'A bot is waiting for you',
    paragraphs: [
      `${escape(sender)} invited you to take over the ${ASSISTANT_PRODUCT_NAME} bot <strong>${escape(bot)}</strong>.`,
      'Its memory, settings, conversations and leads move with it. Once you accept, its answers are charged to your credits.',
      // ORNGBOT-AUTH-PLAN BS3.5: only an OrngBot account can take a bot (OrngPages accounts are separate).
      `Sign in to ${ASSISTANT_PRODUCT_NAME} with this email address, or create a ${ASSISTANT_PRODUCT_NAME} account with it, then review and accept. This invitation expires in seven days.`,
    ],
    cta: { label: 'Review invitation', url },
    footerNote: 'If you were not expecting this invitation, you can ignore it.',
  });
}

/** BA16.6: to the sender once the bot moved. */
export function botTransferCompleteEmail(bot: string, recipient: string) {
  return renderEmailLayout({
    brand: ORNGBOT_EMAIL_BRAND,
    previewText: 'Your bot moved to another account.',
    heading: 'Your bot moved',
    paragraphs: [
      `<strong>${escape(bot)}</strong> now belongs to ${escape(recipient)}, with its memory, conversations and leads.`,
      `Your keys no longer reach it, and its answers are no longer charged to you. Your past usage stays in your history.`,
    ],
  });
}
