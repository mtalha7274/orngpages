import { z } from 'zod';

/**
 * ANALYTICS-SEO-PLAN §4.1: where a visit came from, in the groups the Analytics page shows as tabs. One table, so the
 * server that counts and the page that shows them use the same names.
 */
export const SOURCE_GROUPS = ['search', 'social', 'referral', 'direct', 'ads'] as const;
export type SourceGroup = (typeof SOURCE_GROUPS)[number];

export const SOURCE_GROUP_LABELS: Record<SourceGroup, string> = {
  search: 'Search & AI',
  social: 'Social',
  referral: 'Other sites',
  direct: 'Direct',
  ads: 'Ads',
};

/** What the rollups are broken down by (`site_stats_daily.dimension`). */
export const STAT_DIMENSIONS = [
  'total',
  'source',
  'page',
  'country',
  'device',
  'browser',
  'campaign',
  'not_found',
  'action',
  'action_source',
] as const;
export type StatDimension = (typeof STAT_DIMENSIONS)[number];

/** AS2.6: what visitors did, counted with the source of their visit. */
export const ACTION_KINDS = ['lead', 'call', 'order', 'signup'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export interface ClassifiedSource {
  group: SourceGroup;
  /** Shown on the Sources card: "Google", "Instagram", "ChatGPT", "newsletter", "example.com". */
  name: string;
  /** Search & AI is split into search engines and AI assistants (AS3.3). */
  ai?: boolean;
}

/** Host patterns, checked in order (Gemini before Google). */
const KNOWN_HOSTS: [RegExp, string, 'search' | 'social', boolean?][] = [
  [/^(chatgpt\.com|chat\.openai\.com)$/, 'ChatGPT', 'search', true],
  [/^(www\.)?perplexity\.ai$/, 'Perplexity', 'search', true],
  [/^claude\.ai$/, 'Claude', 'search', true],
  [/^gemini\.google\.com$/, 'Gemini', 'search', true],
  [/^copilot\.microsoft\.com$/, 'Copilot', 'search', true],
  [/^(maps\.google\.[a-z.]+)$/, 'Google Maps', 'search'],
  [/^(www\.)?google\.[a-z.]+$/, 'Google', 'search'],
  [/^(www\.|cn\.)?bing\.com$/, 'Bing', 'search'],
  [/^(html\.|lite\.)?duckduckgo\.com$/, 'DuckDuckGo', 'search'],
  [/^([a-z]+\.)?search\.yahoo\.com$|^(www\.)?yahoo\.com$/, 'Yahoo', 'search'],
  [/^(www\.)?ecosia\.org$/, 'Ecosia', 'search'],
  [/^search\.brave\.com$/, 'Brave Search', 'search'],
  [/^(www\.)?yandex\.[a-z.]+$/, 'Yandex', 'search'],
  [/^(www\.)?baidu\.com$/, 'Baidu', 'search'],
  [/^(www\.)?startpage\.com$/, 'Startpage', 'search'],
  [/^([a-z]+\.)?facebook\.com$|^fb\.me$/, 'Facebook', 'social'],
  [/^([a-z]+\.)?instagram\.com$/, 'Instagram', 'social'],
  [/^([a-z]+\.)?tiktok\.com$/, 'TikTok', 'social'],
  [/^(t\.co|(www\.)?x\.com|(www\.|mobile\.)?twitter\.com)$/, 'X', 'social'],
  [/^([a-z]+\.)?linkedin\.com$|^lnkd\.in$/, 'LinkedIn', 'social'],
  [/^([a-z]+\.)?youtube\.com$|^youtu\.be$/, 'YouTube', 'social'],
  [/^([a-z]+\.)?pinterest\.[a-z.]+$|^pin\.it$/, 'Pinterest', 'social'],
  [/^([a-z]+\.)?reddit\.com$/, 'Reddit', 'social'],
  [/^(www\.)?threads\.(net|com)$/, 'Threads', 'social'],
  [/^([a-z]+\.)?nextdoor\.[a-z.]+$/, 'Nextdoor', 'social'],
  [/^([a-z]+\.)?snapchat\.com$/, 'Snapchat', 'social'],
];

/** `utm_source` values people use for the same places. */
const KNOWN_UTM: Record<string, [string, 'search' | 'social']> = {
  google: ['Google', 'search'],
  bing: ['Bing', 'search'],
  gbp: ['Google Maps', 'search'],
  gmb: ['Google Maps', 'search'],
  chatgpt: ['ChatGPT', 'search'],
  'chatgpt.com': ['ChatGPT', 'search'],
  perplexity: ['Perplexity', 'search'],
  facebook: ['Facebook', 'social'],
  fb: ['Facebook', 'social'],
  instagram: ['Instagram', 'social'],
  ig: ['Instagram', 'social'],
  tiktok: ['TikTok', 'social'],
  twitter: ['X', 'social'],
  x: ['X', 'social'],
  linkedin: ['LinkedIn', 'social'],
  youtube: ['YouTube', 'social'],
  pinterest: ['Pinterest', 'social'],
  nextdoor: ['Nextdoor', 'social'],
};

const AI_NAMES = new Set(['ChatGPT', 'Perplexity', 'Claude', 'Gemini', 'Copilot']);
const PAID_MEDIUMS = new Set([
  'cpc',
  'ppc',
  'paid',
  'paidsocial',
  'paid_social',
  'paid-social',
  'display',
]);

/** A campaign value as stored: lowercase, letters, digits and `-_. `, at most 60 characters. */
export function cleanTag(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const cleaned = value
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9 ._-]+/g, '')
    .slice(0, 60);
  return cleaned || undefined;
}

export interface SourceInput {
  /** The referrer's host only, already lowercased; empty for none. */
  referrerHost?: string;
  utmSource?: string;
  utmMedium?: string;
  /** A `gclid`, `fbclid` or `msclkid` was on the address (never its value). */
  adClick?: boolean;
}

/** AS2.2: a visit's source group and name, from its campaign tags first, then its referrer. */
export function classifySource(input: SourceInput): ClassifiedSource {
  const utmSource = cleanTag(input.utmSource);
  const utmMedium = cleanTag(input.utmMedium);
  const host = (input.referrerHost ?? '').replace(/^www\./, '');
  const fromHost = host
    ? KNOWN_HOSTS.find(([pattern]) => pattern.test(input.referrerHost!))
    : undefined;
  const known = utmSource ? KNOWN_UTM[utmSource] : undefined;
  const name = known?.[0] ?? fromHost?.[1] ?? utmSource ?? (host || 'Direct');
  if (input.adClick || (utmMedium && PAID_MEDIUMS.has(utmMedium))) {
    return { group: 'ads', name: name === 'Direct' ? 'Ads' : name };
  }
  if (known) {
    return { group: known[1], name: known[0], ai: AI_NAMES.has(known[0]) || undefined };
  }
  if (utmMedium === 'email' || utmMedium === 'newsletter') {
    return { group: 'referral', name: utmSource ?? 'Email' };
  }
  if (utmSource) {
    return { group: fromHost?.[2] ?? 'referral', name: fromHost?.[1] ?? utmSource };
  }
  if (fromHost) {
    return { group: fromHost[2], name: fromHost[1], ai: fromHost[3] || undefined };
  }
  return host ? { group: 'referral', name: host } : { group: 'direct', name: 'Direct' };
}

/** Whether a source name is an AI assistant (the Search & AI tab splits them out). */
export function isAiSource(name: string): boolean {
  return AI_NAMES.has(name);
}

/** `POST /_forms/visit`: what the site runtime sends. Older sites send only `path`. */
export const VisitBeaconSchema = z.object({
  path: z.string().min(1).max(300),
  /** The referrer's host (the runtime never sends the full address). */
  ref: z.string().max(253).optional(),
  us: z.string().max(200).optional(),
  um: z.string().max(200).optional(),
  uc: z.string().max(200).optional(),
  /** An ad click id was present. */
  ad: z.literal(1).optional(),
  /** The page is the site's 404 page. */
  nf: z.literal(1).optional(),
});
export type VisitBeacon = z.infer<typeof VisitBeaconSchema>;

/** AS3.2: the Analytics page's ranges. */
export const ANALYTICS_RANGES = ['today', '7d', '30d', '12m'] as const;
export const AnalyticsRangeSchema = z.enum(ANALYTICS_RANGES);
export type AnalyticsRange = z.infer<typeof AnalyticsRangeSchema>;

export const AnalyticsQuerySchema = z.object({
  range: AnalyticsRangeSchema.default('7d'),
  group: z.enum(['all', ...SOURCE_GROUPS]).default('all'),
});
export type AnalyticsQuery = z.infer<typeof AnalyticsQuerySchema>;

export interface AnalyticsNumbers {
  visits: number;
  visitors: number;
  pageviews: number;
}

export interface AnalyticsBreakdownRow {
  value: string;
  /** Visits for sources, countries, devices and campaigns; page views for pages. */
  count: number;
}

/** `GET /projects/:id/analytics`. */
export interface AnalyticsResponse {
  range: AnalyticsRange;
  group: 'all' | SourceGroup;
  /** First and last day shown, in the site's time zone (`YYYY-MM-DD`). */
  from: string;
  to: string;
  timeZone: string;
  /** Each tab's visits in the range (Ads only matters when it's above zero). */
  groups: Record<'all' | SourceGroup, number>;
  totals: AnalyticsNumbers;
  /** The same length of time just before, for the change shown next to each number. */
  previous: AnalyticsNumbers;
  /** A point per day (per month for 12 months), every one filled. */
  series: ({ bucket: string } & AnalyticsNumbers)[];
  breakdowns: {
    source: AnalyticsBreakdownRow[];
    page: AnalyticsBreakdownRow[];
    country: AnalyticsBreakdownRow[];
    device: AnalyticsBreakdownRow[];
    campaign: AnalyticsBreakdownRow[];
  };
  /** The Search & AI tab: search engines and AI assistants apart. */
  searchSplit?: { search: number; ai: number };
  /** AS2.6: leads, calls, orders and sign-ups, each with where they came from (sources only on the All tab). */
  actions: { kind: ActionKind; count: number; sources: AnalyticsBreakdownRow[] }[];
  /** When the site first went live (null: never). */
  publishedAt: string | null;
}
