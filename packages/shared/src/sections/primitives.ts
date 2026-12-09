import { z } from 'zod';

const HTML_MARKUP = /<\/?[a-z!][^>]*>/i;
const noHtml = (value: string) => !HTML_MARKUP.test(value);

/** Plain text with a length cap. No field anywhere accepts HTML. */
export function shortText(max: number) {
  return z
    .string()
    .trim()
    .min(1, 'This is required')
    .max(max, `Keep this under ${max} characters`)
    .refine(noHtml, 'HTML is not allowed');
}

/** Bold, italic, links and lists only; rendered as React elements, never as HTML (F3.3.3). */
export function safeMarkdown(max: number) {
  return shortText(max);
}

export const HttpsUrlSchema = z.url({ protocol: /^https$/, error: 'Use a full https:// link' });

/** Lenient format check; E.164 normalization happens server-side with libphonenumber-js (B11.1.3). */
export const PhoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[\d\s().-]{7,20}$/, 'Enter a valid phone number')
  .refine((value) => value.replaceAll(/\D/g, '').length >= 7, 'Enter a valid phone number');

export type CtaTargetKind = 'section' | 'tel' | 'mailto' | 'url';

export interface ParsedCtaTarget {
  kind: CtaTargetKind;
  value: string;
}

/**
 * `section:<id>` (or `section:@<type>` for the first section of a type), `tel:`, `mailto:` or an `https://` URL.
 * Returns null for anything else.
 */
export function parseCtaTarget(target: string): ParsedCtaTarget | null {
  if (/^section:@?[\w-]+$/.test(target)) {
    return { kind: 'section', value: target.slice('section:'.length) };
  }
  if (/^tel:\+?[\d\s().-]{5,20}$/.test(target)) {
    return { kind: 'tel', value: target.slice('tel:'.length) };
  }
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
    return { kind: 'mailto', value: target.slice('mailto:'.length) };
  }
  return HttpsUrlSchema.safeParse(target).success ? { kind: 'url', value: target } : null;
}

export const CtaTargetSchema = z
  .string()
  .trim()
  .refine(
    (target) => parseCtaTarget(target) !== null,
    'Link to a section, a phone number, an email or an https:// page',
  );

export const CtaSchema = z.object({
  label: shortText(30),
  target: CtaTargetSchema,
});
export type Cta = z.infer<typeof CtaSchema>;

/** An uploaded or imported asset; its URL, size and variants come from the render snapshot's asset map. */
export const AssetImageRefSchema = z.object({
  assetId: z.string().min(1),
  alt: shortText(160).optional(),
});

/** A direct image URL (template library, stock photos). The server restricts which hosts are allowed. */
export const UrlImageRefSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  alt: shortText(160),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

export const ImageRefSchema = z.union([AssetImageRefSchema, UrlImageRefSchema]);
export type ImageRef = z.infer<typeof ImageRefSchema>;

/** Resolved asset data the renderer needs for `{ assetId }` references (width/height prevent layout shift). */
export const RenderAssetSchema = z.object({
  id: z.string().min(1),
  url: z.url(),
  alt: z.string().max(160).default(''),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  variants: z.array(z.object({ width: z.number().int().positive(), url: z.url() })).default([]),
  attribution: z
    .object({
      source: z.literal('pexels'),
      photographer: z.string(),
      photographerUrl: z.url(),
      sourceUrl: z.url(),
    })
    .optional(),
});
export type RenderAsset = z.infer<typeof RenderAssetSchema>;

/** Like `shortText` but may be empty: for drafts saved while the owner is still typing. */
export function draftText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters`)
    .refine(noHtml, 'HTML is not allowed');
}
