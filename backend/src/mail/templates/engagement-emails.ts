import { PRODUCT_NAME } from '@repo/shared';
import {
  emailHeadHtml,
  emailImageHtml,
  renderEmailLayout,
  type RenderedEmail,
} from './base-layout';

/**
 * RE-ENGAGEMENT-PLAN: the emails that bring owners back. Personal emails look like a normal email from a person (no
 * card, no banner); automatic ones are short, show the owner's own site, have one button and an unsubscribe line.
 * Every owner-written value (names, site names, an admin's text) is escaped here or by the caller.
 */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const LINK_STYLE = 'color:#1d4ed8;';

/** Turns the http(s) links in already-escaped text into links (a trailing full stop or bracket stays text). */
function linkify(escaped: string): string {
  return escaped.replaceAll(/https?:\/\/[^\s<]+/g, (match) => {
    const url = match.replace(/[.,!?;:)]+$/, '');
    const rest = match.slice(url.length);
    return `<a href="${url}" style="${LINK_STYLE}">${url}</a>${rest}`;
  });
}

/** Plain text in, paragraphs out: blank lines split paragraphs, single line breaks stay. */
function paragraphsOf(text: string): string[] {
  return text
    .replaceAll('\r\n', '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

export interface EmailImage {
  url: string;
  alt: string;
  /** Where the image leads when clicked. */
  href: string;
}

export interface PersonalEmailInput {
  /** As written in the admin, placeholders already filled. */
  body: string;
  fromName: string;
  /** "Talha", for "Replies come straight to Talha". */
  senderName: string;
  screenshot: EmailImage | null;
  unsubscribeUrl: string;
}

/** RE9: a personal email from someone on our team. */
export function personalEmailTemplate(input: PersonalEmailInput): RenderedEmail {
  const paragraphs = paragraphsOf(input.body);
  const body = paragraphs
    .map(
      (paragraph) =>
        `<p style="margin:0 0 16px;">${linkify(escapeHtml(paragraph)).replaceAll('\n', '<br />')}</p>`,
    )
    .join('\n');
  const first = escapeHtml(input.senderName);
  const footer = `Sent by ${escapeHtml(input.fromName)}. Replies come straight to ${first}. <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#8a8a8a;">Stop emails like this</a>`;
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    ${emailHeadHtml()}
  </head>
  <body style="margin:0;padding:24px 16px;background:#ffffff;">
    <div style="max-width:560px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f1f1f;">
      ${body}
      ${input.screenshot ? emailImageHtml(input.screenshot, { width: 480, margin: '24px 0', line: '#e5e5e5', radius: 10 }) : ''}
      <p style="margin:32px 0 0;color:#8a8a8a;font-size:12px;">${footer}</p>
    </div>
  </body>
</html>`;
  const text = [
    paragraphs.join('\n\n'),
    ...(input.screenshot ? ['', `${input.screenshot.alt}: ${input.screenshot.href}`] : []),
    '',
    `Sent by ${input.fromName}. Replies come straight to ${input.senderName}.`,
    `Stop emails like this: ${input.unsubscribeUrl}`,
  ].join('\n');
  return { html, text };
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
