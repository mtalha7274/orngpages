import { PRODUCT_NAME } from '@repo/shared';
import { renderEmailLayout, type RenderedEmail } from './base-layout';

const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** SECURITY-FIXES-PLAN SF1.4: to our team (`ADMIN_EMAIL`) when the scam check held or blocked a publish. */
export function safetyAlertTemplate(input: {
  verdict: 'hold' | 'block';
  siteName: string;
  host: string;
  ownerEmail: string;
  signals: string[];
  aiReason: string | null;
  adminUrl: string;
}): RenderedEmail & { subject: string } {
  const what = input.verdict === 'block' ? 'blocked' : 'held for review';
  return {
    subject: `[${PRODUCT_NAME}] A site was ${what}: ${input.host}`,
    ...renderEmailLayout({
      previewText: `${input.siteName}: ${input.signals.slice(0, 3).join(', ')}`,
      heading: input.verdict === 'block' ? 'A site was blocked' : 'A site is waiting for review',
      paragraphs: [
        `<strong>${escape(input.siteName)}</strong> (${escape(input.host)}), owned by ${escape(input.ownerEmail)}, was ${what} at publish. Its live version, if any, is unchanged.`,
        `What the check saw: ${input.signals.map(escape).join('; ')}.`,
        input.aiReason ? `The AI check: ${escape(input.aiReason)}` : '',
        input.verdict === 'block'
          ? 'The owner was told it asks for sign-in or payment details for another company. Approve it in the admin if that was wrong.'
          : 'The owner was told we review sites before they go live. Approve or block it in the admin.',
      ].filter(Boolean),
      cta: { label: 'Open held sites', url: input.adminUrl },
    }),
  };
}
