import { ProjectIntentSchema } from '../app/requirements';
import { z } from 'zod';
import { FeatureIntentSchema } from '../app/intent';
import { BusinessTypeSchema, GoalSchema, VibeSchema } from '../intake/enums';
import {
  draftText,
  HttpsUrlSchema,
  ImageRefSchema,
  PhoneSchema,
  shortText,
} from '../sections/primitives';

const TimeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time like 09:30');

export const DAYS_OF_WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export const OpeningHoursSchema = z
  .object({
    day: z.enum(DAYS_OF_WEEK),
    open: TimeOfDaySchema.optional(),
    close: TimeOfDaySchema.optional(),
    closed: z.boolean(),
  })
  .refine(
    (hours) => hours.closed || (hours.open && hours.close),
    'Add opening and closing times, or mark the day closed',
  );
export type OpeningHours = z.infer<typeof OpeningHoursSchema>;

export const AddressSchema = z.object({
  line1: shortText(120),
  line2: shortText(120).optional(),
  city: shortText(80),
  region: shortText(80),
  postalCode: shortText(20),
  country: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code like US'),
});
export type Address = z.infer<typeof AddressSchema>;

export const SOCIAL_NETWORKS = [
  'instagram',
  'facebook',
  'tiktok',
  'youtube',
  'x',
  'linkedin',
  'yelp',
  'google',
] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

export const SocialsSchema = z.object({
  instagram: HttpsUrlSchema.optional(),
  facebook: HttpsUrlSchema.optional(),
  tiktok: HttpsUrlSchema.optional(),
  youtube: HttpsUrlSchema.optional(),
  x: HttpsUrlSchema.optional(),
  linkedin: HttpsUrlSchema.optional(),
  yelp: HttpsUrlSchema.optional(),
  google: HttpsUrlSchema.optional(),
});
export type Socials = z.infer<typeof SocialsSchema>;

/** Business facts shared by every section (navbar, footer, contact, hours). Source of truth for structured data. */
export const SiteSettingsSchema = z.object({
  businessName: shortText(80),
  tagline: shortText(120).optional(),
  logo: ImageRefSchema.optional(),
  /** The browser tab icon (favicon). Without one, live sites use the logo, else the site's initials (AS1.2). */
  favicon: ImageRefSchema.optional(),
  phone: PhoneSchema.optional(),
  email: z.email().optional(),
  bookingUrl: HttpsUrlSchema.optional(),
  address: AddressSchema.optional(),
  serviceArea: shortText(160).optional(),
  hours: z.array(OpeningHoursSchema).max(7).optional(),
  socials: SocialsSchema.default({}),
});
export type SiteSettings = z.infer<typeof SiteSettingsSchema>;

export const SeoSchema = z.object({
  title: shortText(60).optional(),
  description: shortText(160).optional(),
  ogImage: ImageRefSchema.optional(),
});
export type Seo = z.infer<typeof SeoSchema>;

/** ANALYTICS-SEO-PLAN AS1.11: the search engines and sites whose ownership tag an owner can paste, by `meta` name. */
export const VERIFICATION_META_NAMES = {
  google: 'google-site-verification',
  bing: 'msvalidate.01',
  pinterest: 'p:domain_verify',
  facebook: 'facebook-domain-verification',
  yandex: 'yandex-verification',
} as const;
export type VerificationSite = keyof typeof VERIFICATION_META_NAMES;

const VerificationTokenSchema = z
  .string()
  .regex(/^[A-Za-z0-9_\-.:=+/]{4,200}$/, 'Paste the code from the verification tag');

/**
 * ANALYTICS-SEO-PLAN AS1.9-AS1.11: how the live site talks to search engines and AI crawlers. Applies to the live site
 * as soon as it's saved (a re-render), not with the next publish.
 */
export const SearchSettingsSchema = z.object({
  /** "Show in search engines" off: `noindex` on every page and `Disallow: /`. */
  hidden: z.boolean().default(false),
  /** "Don't let AI companies train on my site": blocks the training crawlers only (AS0.3). */
  blockAiTraining: z.boolean().default(false),
  verification: z
    .object({
      google: VerificationTokenSchema.optional(),
      bing: VerificationTokenSchema.optional(),
      pinterest: VerificationTokenSchema.optional(),
      facebook: VerificationTokenSchema.optional(),
      yandex: VerificationTokenSchema.optional(),
    })
    .default({}),
});
export type SearchSettings = z.infer<typeof SearchSettingsSchema>;

/** `PUT /projects/:id/search-settings`: what changed. A verification value is the pasted tag or code; null removes it. */
export const UpdateSearchSettingsRequestSchema = z.object({
  hidden: z.boolean().optional(),
  blockAiTraining: z.boolean().optional(),
  verification: z
    .object({
      google: z.string().max(500).nullable().optional(),
      bing: z.string().max(500).nullable().optional(),
      pinterest: z.string().max(500).nullable().optional(),
      facebook: z.string().max(500).nullable().optional(),
      yandex: z.string().max(500).nullable().optional(),
    })
    .optional(),
});
export type UpdateSearchSettingsRequest = z.infer<typeof UpdateSearchSettingsRequestSchema>;

/** The code inside a pasted tag (`<meta name="google-site-verification" content="abc" />`), or the text itself. */
export function verificationToken(pasted: string): string {
  const content = /content\s*=\s*["']([^"']+)["']/i.exec(pasted)?.[1];
  return (content ?? pasted).trim();
}

export const IntakeAnswersSchema = z.object({
  businessName: shortText(80),
  businessType: z.union([BusinessTypeSchema, z.object({ other: shortText(60) })]),
  description: shortText(300).optional(),
  targetCustomers: z.array(shortText(60)).max(8),
  vibe: z.array(VibeSchema).min(1).max(2),
  brandColors: z.union([
    z
      .array(z.string().regex(/^#[0-9a-f]{6}$/i))
      .min(1)
      .max(3),
    z.literal('none'),
  ]),
  logoAssetId: z.string().min(1).optional(),
  services: z.array(shortText(60)).max(12),
  serviceArea: shortText(160).optional(),
  contact: z.object({
    phone: PhoneSchema.optional(),
    email: z.email().optional(),
    address: AddressSchema.optional(),
  }),
  socials: SocialsSchema.optional(),
  goals: z.array(GoalSchema).min(1),
  existingContent: z.string().trim().max(5000).optional(),
});
export type IntakeAnswers = z.infer<typeof IntakeAnswersSchema>;

const NETWORK_HOSTS: Record<SocialNetwork, RegExp> = {
  instagram: /instagram\.com/i,
  facebook: /(facebook|fb)\.com/i,
  tiktok: /tiktok\.com/i,
  youtube: /(youtube\.com|youtu\.be)/i,
  x: /(^|\.)(x|twitter)\.com/i,
  linkedin: /linkedin\.com/i,
  yelp: /yelp\./i,
  google: /(google\.|g\.page|goo\.gl)/i,
};

/**
 * Intake answers while the owner is still filling them in (autosave). Everything is optional and strings may be
 * partial; the full IntakeAnswersSchema is enforced when intake is completed.
 */
export const IntakeDraftSchema = z.object({
  intent: ProjectIntentSchema.optional(),
  businessName: draftText(80).optional(),
  businessType: z.union([BusinessTypeSchema, z.object({ other: draftText(60) })]).optional(),
  description: draftText(300).optional(),
  targetCustomers: z.array(shortText(60)).max(8).optional(),
  vibe: z.array(VibeSchema).max(2).optional(),
  brandColors: z
    .union([z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).max(3), z.literal('none')])
    .optional(),
  logoAssetId: z.string().min(1).nullable().optional(),
  services: z.array(shortText(60)).max(12).optional(),
  serviceArea: draftText(160).optional(),
  contact: z
    .object({
      phone: draftText(30).optional(),
      email: draftText(254).optional(),
      address: z
        .object({
          line1: draftText(120).optional(),
          line2: draftText(120).optional(),
          city: draftText(80).optional(),
          region: draftText(80).optional(),
          postalCode: draftText(20).optional(),
          country: draftText(2).optional(),
        })
        .optional(),
    })
    .optional(),
  socials: z
    .object({
      instagram: draftText(200).optional(),
      facebook: draftText(200).optional(),
      tiktok: draftText(200).optional(),
      google: draftText(200).optional(),
    })
    .optional(),
  goals: z.array(GoalSchema).max(4).optional(),
  existingContent: z.string().trim().max(5000).optional(),
  /** The chat intake's summary of everything the owner told the AI before the first build. */
  brief: z.string().trim().max(4000).optional(),
  /** APP-INTENT-PLAN AD1: what the idea needs beyond pages, saved with the brief so later turns (and a flag turned on
   * later, AD6) can still act on it. */
  features: z.array(FeatureIntentSchema).max(8).optional(),
  /** PROTOTYPE-QUALITY-PLAN PQ1.5: where the business is (ISO 3166 code, "PK" for a Lahore bakery), read from the
   * first message: the store's currency and whether Stripe can take its cards. */
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
});
export type IntakeDraft = z.infer<typeof IntakeDraftSchema>;

const PROFILE_URLS: Partial<Record<SocialNetwork, (handle: string) => string>> = {
  instagram: (handle) => `https://instagram.com/${handle}`,
  facebook: (handle) => `https://facebook.com/${handle}`,
  tiktok: (handle) => `https://www.tiktok.com/@${handle}`,
  youtube: (handle) => `https://www.youtube.com/@${handle}`,
  x: (handle) => `https://x.com/${handle}`,
};

/**
 * Accepts a handle (`@crystalclear`) or a link (`instagram.com/crystalclear`) and returns a canonical https URL.
 * Returns null when the input can't be turned into a link (e.g. a bare handle for Yelp or Google).
 */
export function normalizeSocialLink(network: SocialNetwork, input: string): string | null {
  const value = input.trim();
  if (!value) {
    return null;
  }
  // Handles can contain dots (TikTok, Instagram), so only treat input as a link when it clearly is one.
  const looksLikeUrl =
    /^https?:\/\//i.test(value) ||
    value.includes('/') ||
    /^www\./i.test(value) ||
    NETWORK_HOSTS[network].test(value);
  if (looksLikeUrl) {
    const url = /^https?:\/\//i.test(value)
      ? value.replace(/^http:\/\//i, 'https://')
      : `https://${value}`;
    return HttpsUrlSchema.safeParse(url).success ? url : null;
  }
  const handle = value.replace(/^@/, '');
  const buildProfileUrl = PROFILE_URLS[network];
  return buildProfileUrl && /^[\w.]{1,60}$/.test(handle) ? buildProfileUrl(handle) : null;
}

/** ANALYTICS-SEO-PLAN AS4.2: how much a finding matters for search. */
export type SeoImpact = 'high' | 'medium' | 'low';

/** What the finding's button does: a chat message to the agent (normal credits), a setting, a redirect, or publish. */
export type SeoFix =
  | { kind: 'ai'; message: string }
  | { kind: 'show-in-search' }
  | { kind: 'redirect'; fromPath: string }
  | { kind: 'publish' };

export interface SeoFinding {
  /** Stable per check and page (`description-missing:/services`), so the page can key and dismiss it. */
  id: string;
  impact: SeoImpact;
  title: string;
  detail: string;
  page?: string;
  fix?: SeoFix;
}

export interface SeoPageInfo {
  path: string;
  title: string;
  description: string | null;
  ogImage: string | null;
  /** Signed-in, role and parameter pages are left out of search on purpose. */
  inSearch: boolean;
}

export interface SeoRedirectInfo {
  fromPath: string;
  toPath: string;
  reason: string;
  createdAt: string;
}

/** `GET /projects/:id/seo`: the SEO & AI search page. */
export interface SeoReviewResponse {
  checkedAt: string;
  published: boolean;
  liveUrl: string | null;
  findings: SeoFinding[];
  pages: SeoPageInfo[];
  search: SearchSettings;
  redirects: SeoRedirectInfo[];
  /** Addresses visitors asked for that don't exist (last 30 days), most hits first. */
  brokenLinks: { path: string; hits: number }[];
  /** Search engines and AI assistants that read the site (last 30 days). */
  crawlers: { name: string; fetches: number }[];
  /** AS4.6: the address to paste into the Google Business Profile, so those visits show as Google Maps. */
  mapsLink: string | null;
}

/** `PATCH /projects/:id/seo/pages`: one page's search title and description (saved to `site.json`, with Undo). */
export const UpdateSeoPageRequestSchema = z.object({
  path: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(300).nullable().optional(),
});
export type UpdateSeoPageRequest = z.infer<typeof UpdateSeoPageRequestSchema>;

/** `POST /projects/:id/seo/redirects`: the owner sends an old address somewhere (AS1.7.6). */
export const AddRedirectRequestSchema = z.object({
  fromPath: z.string().min(1).max(200),
  toPath: z.string().min(1).max(200),
});
export type AddRedirectRequest = z.infer<typeof AddRedirectRequestSchema>;
