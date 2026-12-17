import { type AccountProduct, ASSISTANT_PRODUCT_NAME, PRODUCT_NAME } from '@repo/shared';

/**
 * The one email layout (no React Email: a hand-written, table-based layout is what every mail app renders the same,
 * Outlook included, and it carries a plain-text twin). Every email renders through this so they all look like one
 * product: the warm paper of the public pages, one white card, one dark pill button, and a quiet footer.
 *
 * Light only. The head declares it (`emailHeadHtml`), which keeps Apple Mail and the other apps that honour
 * `color-scheme` from darkening it. Gmail's Android and iOS apps (and Outlook for Windows) darken it anyway: light
 * backgrounds turn dark and dark text turns light, while dark fills and images stay as they are. So nothing may
 * depend on a light background to be seen: the button's thin mid-grey outline keeps the black pill's shape on a
 * darkened card, and the logo is an image on a tile the colour of the page.
 *
 * Paragraphs, the heading and notes are trusted HTML: callers escape anything an owner or visitor typed.
 */
export interface EmailLayoutInput {
  previewText: string;
  heading: string;
  /** Paragraphs of body copy (trusted HTML). */
  paragraphs: string[];
  cta?: { label: string; url: string };
  /** A small note at the bottom of the card, under a hairline (trusted HTML). */
  footerNote?: string;
  /** Whose email it is. Ours by default (the product mark and name); an owner's store or app emails show the
   * business's name instead, never ours. `product: 'bot'` is OrngBot's look (ORNGBOT-AUTH-PLAN BS2.3). */
  brand?: EmailBrand;
  /** A picture under the text (a site's screenshot), linking somewhere. */
  image?: { url: string; alt: string; href: string };
  /** Also print the button's link as text, for mail apps that block buttons (sign-in and reset links). */
  showLink?: boolean;
  /** The line under the card: why they got it, and a link to stop emails like it. */
  footer?: { reason?: string; unsubscribeUrl?: string; unsubscribeLabel?: string };
  /** MCP-FIRST-PLAN MF9: the account builds with its own AI (the builder's AI chat is off for it): our line says so. */
  ownAi?: boolean;
}

export interface EmailBrand {
  name: string;
  ours: boolean;
  /** Which of our products (ours only): its mark and footer line. OrngPages' when absent. */
  product?: AccountProduct;
}

/** ORNGBOT-AUTH-PLAN BS2.3, ORNGBOT-REBRAND-PLAN BR1.2: the bot product's emails: its name, its mark and its own
 * footer line. */
export const ORNGBOT_EMAIL_BRAND: EmailBrand = {
  name: ASSISTANT_PRODUCT_NAME,
  ours: true,
  product: 'bot',
};

/** Our brand for an account's product. */
export function emailBrandFor(product: AccountProduct): EmailBrand {
  return product === 'bot' ? ORNGBOT_EMAIL_BRAND : { name: PRODUCT_NAME, ours: true };
}

/** The line under the bot product's emails. */
const BOT_FOOTER = `${ASSISTANT_PRODUCT_NAME}: a chat assistant that answers from your own website.`;

export interface RenderedEmail {
  html: string;
  text: string;
}

const INK = '#151412';
const BODY = '#3b3a37';
const MUTED = '#8a8780';
const LINE = '#ebe8e2';
const PAPER = '#f4f2ee';
/** The brand mark's colour (`frontend/public/favicon.svg`). */
const MARK = '#495464';
/** The bot product's mark: a black disc (`assistant-app/src/components/common/Mark.tsx`). */
const BOT_MARK = '#111111';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/**
 * The button: a black pill with white words and a thin mid-grey outline. On the white card the outline is a quiet
 * ring; when Gmail's app darkens the email the black fill stays black on a near-black card, and the outline is what
 * keeps the pill visible. A business's emails get the same pill (their colour isn't ours to guess).
 */
const BUTTON = {
  ours: { fill: INK, outline: '#8a8780' },
  business: { fill: INK, outline: '#8a8780' },
};
const OUTLINE_WIDTH = '1.5px';

function attr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** The `<head>` lines every email shares: light only, so mail apps that honour it don't darken the email. */
export function emailHeadHtml(): string {
  return `<meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light" />
    <style>
      :root { color-scheme: light only; supported-color-schemes: light; }
    </style>`;
}

/**
 * A picture in an email (a site's screenshot), linking somewhere, with a hairline edge. Its alt text reads like small
 * print if the picture doesn't load. The height follows the picture (screenshots vary in height, so none is fixed).
 */
export function emailImageHtml(
  image: { url: string; alt: string; href: string },
  options: { width: number; margin: string; line?: string; radius?: number },
): string {
  const { width, margin, line = LINE, radius = 12 } = options;
  return `<p style="margin:${margin};"><a href="${attr(image.href)}" style="text-decoration:none;"><img src="${attr(image.url)}" alt="${attr(image.alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:1px solid ${line};border-radius:${radius}px;outline:none;text-decoration:none;font-family:${FONT};font-size:13px;line-height:1.4;color:${MUTED};" /></a></p>`;
}

/** The logo image (`frontend/public/email-logo.png`, served by the app: the brand mark on a tile the colour of the
 * page, so it can't be recoloured and stays visible when a mail app darkens the email). The bot product's is
 * `assistant-app/public/email-logo.png`, on its own app (BR1.2). Null without that app's address. */
function logoUrl(product: AccountProduct): string | null {
  const app = (product === 'bot' ? process.env.ASSISTANT_APP_URL : process.env.APP_URL)
    ?.trim()
    .replace(/\/+$/, '');
  return app ? `${app}/email-logo.png` : null;
}

/**
 * The product mark: the logo image, or (no app address: tests and scripts) the mark drawn with styled spans, its eyes
 * in the upper half like the brand mark's. Both take 32px with the 24px mark in the middle. The image is empty-alt:
 * the name follows.
 */
function markHtml(product: AccountProduct = 'pages'): string {
  const url = logoUrl(product);
  if (url) {
    return `<img src="${attr(url)}" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border:0;outline:none;" />`;
  }
  const eye = `<span style="display:inline-block;width:3px;height:5px;margin:8px 1.5px 0;border-radius:2px;background:#f4f4f2;"></span>`;
  // The bot product's mark, drawn: a plain dark disc (a dark fill stays when a mail app darkens the email).
  if (product === 'bot') {
    return `<span style="display:block;width:24px;height:24px;margin:4px;border-radius:12px;background:${BOT_MARK};font-size:0;line-height:0;"></span>`;
  }
  return `<span style="display:block;width:24px;height:24px;margin:4px;border-radius:12px;background:${MARK};text-align:center;font-size:0;line-height:0;">${eye}${eye}</span>`;
}

function headerHtml(brand: EmailBrand): string {
  const name = `<span style="font-size:16px;font-weight:650;letter-spacing:-0.01em;color:${INK};">${brand.name}</span>`;
  if (!brand.ours) return `<tr><td style="padding:0 4px 18px;">${name}</td></tr>`;
  // The mark's 32px box has 4px around the 24px mark: the paddings below make up for it, so the mark and the name
  // sit where they always did.
  return `<tr><td style="padding:0 4px 14px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding-right:6px;vertical-align:middle;">${markHtml(brand.product)}</td><td style="vertical-align:middle;">${name}</td></tr></table></td></tr>`;
}

function buttonHtml(
  cta: { label: string; url: string },
  colors: { fill: string; outline: string },
): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 4px;border-collapse:separate;"><tr><td align="center" bgcolor="${colors.fill}" style="border-radius:999px;background:${colors.fill};border:${OUTLINE_WIDTH} solid ${colors.outline};mso-padding-alt:12px 25px;"><a href="${attr(cta.url)}" style="display:inline-block;padding:12px 25px;border-radius:999px;background:${colors.fill};font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${cta.label}</a></td></tr></table>`;
}

export function renderEmailLayout(input: EmailLayoutInput): RenderedEmail {
  const brand = input.brand ?? { name: PRODUCT_NAME, ours: true };
  const button = brand.ours ? BUTTON.ours : BUTTON.business;
  const paragraphsHtml = input.paragraphs
    .map(
      (paragraph) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${BODY};">${paragraph}</p>`,
    )
    .join('\n');
  const imageHtml = input.image
    ? emailImageHtml(input.image, { width: 456, margin: '8px 0 20px' })
    : '';
  const ctaHtml = input.cta
    ? `${buttonHtml(input.cta, button)}${
        input.showLink
          ? `<p style="margin:14px 0 0;font-size:12px;line-height:1.5;color:${MUTED};word-break:break-all;">Button not working? Paste this link into your browser:<br /><a href="${attr(input.cta.url)}" style="color:${MUTED};">${input.cta.url}</a></p>`
          : ''
      }`
    : '';
  const noteHtml = input.footerNote
    ? `<p style="margin:24px 0 0;padding-top:18px;border-top:1px solid ${LINE};font-size:13px;line-height:1.55;color:${MUTED};">${input.footerNote}</p>`
    : '';
  const footer = input.footer;
  const footerLine = [
    footer?.reason ??
      (brand.ours
        ? brand.product === 'bot'
          ? BOT_FOOTER
          : // MF-U3 (switch day): every owner builds with their own AI now.
            `${PRODUCT_NAME}: websites for small businesses, built with the AI you already use.`
        : ''),
    footer?.unsubscribeUrl
      ? `<a href="${attr(footer.unsubscribeUrl)}" style="color:${MUTED};text-decoration:underline;">${footer.unsubscribeLabel ?? 'Unsubscribe'}</a>`
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    ${emailHeadHtml()}
    <title>${input.heading}</title>
  </head>
  <body style="margin:0;padding:0;background:${PAPER};">
    <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${input.previewText}</span>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background:${PAPER};font-family:${FONT};">
      <tr><td align="center" style="padding:${brand.ours ? 32 : 36}px 16px 40px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
          ${headerHtml(brand)}
          <tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;padding:32px 32px 30px;">
            <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:650;letter-spacing:-0.015em;color:${INK};">${input.heading}</h1>
            ${paragraphsHtml}
            ${imageHtml}
            ${ctaHtml}
            ${noteHtml}
          </td></tr>
          ${footerLine ? `<tr><td style="padding:18px 8px 0;text-align:center;font-size:12px;line-height:1.55;color:${MUTED};">${footerLine}</td></tr>` : ''}
        </table>
      </td></tr>
    </table>
  </body>
</html>`;

  const text = [
    stripTags(input.heading),
    '',
    ...input.paragraphs.map((paragraph) => stripTags(paragraph)),
    ...(input.image ? ['', `${input.image.alt}: ${input.image.href}`] : []),
    ...(input.cta ? ['', `${stripTags(input.cta.label)}: ${input.cta.url}`] : []),
    ...(input.footerNote ? ['', stripTags(input.footerNote)] : []),
    ...(footer?.reason ? ['', stripTags(footer.reason)] : []),
    ...(footer?.unsubscribeUrl
      ? [`${footer.unsubscribeLabel ?? 'Unsubscribe'}: ${footer.unsubscribeUrl}`]
      : []),
  ].join('\n');

  return { html, text };
}

/** Plain text from trusted HTML (tags out, the few entities we write decoded). */
export function stripTags(value: string): string {
  return value
    .replaceAll(/<br\s*\/?>/g, '\n')
    .replaceAll(/<[^>]*>/g, '')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}
