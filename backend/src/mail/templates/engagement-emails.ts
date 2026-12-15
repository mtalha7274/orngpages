import { PRODUCT_NAME } from '@repo/shared';
import { renderEmailLayout, type RenderedEmail } from './base-layout';

/**
 * RE-ENGAGEMENT-PLAN: the automatic emails that bring owners back: short, showing the owner's own site, with one
 * button and an unsubscribe line. Every owner-written value (names, site names) is escaped here or by the caller.
 */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface EmailImage {
  url: string;
  alt: string;
  /** Where the image leads when clicked. */
  href: string;
}

export interface EngagementEmailInput {
  previewText: string;
  heading: string;
  /** Already-escaped HTML (the caller escapes owner values). */
  paragraphs: string[];
  image?: EmailImage | null;
  cta: { label: string; url: string };
  /** Why they got it ("You're getting this because of your OrngPages account."). */
  reason: string;
  unsubscribeUrl: string;
}

/** RE1 to RE6: one automatic reminder or report, on the shared layout. */
export function engagementEmailTemplate(input: EngagementEmailInput): RenderedEmail {
  return renderEmailLayout({
    previewText: input.previewText,
    heading: input.heading,
    paragraphs: input.paragraphs,
    image: input.image ?? undefined,
    cta: input.cta,
    footer: {
      reason: input.reason,
      unsubscribeUrl: input.unsubscribeUrl,
      unsubscribeLabel: 'Stop reminders',
    },
  });
}

/** The line under every reminder: why the owner got it. */
export function engagementReason(): string {
  return `You're getting this because of your ${PRODUCT_NAME} account.`;
}
