import {
  type SearchSettings,
  SearchSettingsSchema,
  VERIFICATION_META_NAMES,
  type VerificationSite,
} from '@repo/shared';

/**
 * ANALYTICS-SEO-PLAN AS1.10: crawlers that collect pages to train AI models. Blocking them doesn't remove a site from
 * AI answers: search and user fetches (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot)
 * stay allowed, and Google's AI Overviews use Googlebot (`Google-Extended` only covers Gemini training).
 */
export const AI_TRAINING_BOTS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'CCBot',
  'Applebot-Extended',
  'meta-externalagent',
] as const;

/** The owner's settings with every default filled in (stored values may be partial or from an older shape). */
export function searchSettingsOf(stored: unknown): SearchSettings {
  const parsed = SearchSettingsSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : SearchSettingsSchema.parse({});
}

/** AS1.9, AS1.10: `robots.txt` for a live site. */
export function robotsTxt(siteUrl: string, search: SearchSettings): string {
  if (search.hidden) {
    // Hidden from search: nothing is crawled. The sitemap stays listed for Search Console, which still reads it.
    return `User-agent: *\nDisallow: /\n`;
  }
  const training = search.blockAiTraining
    ? `\n# AI training crawlers (the owner turned these off)\n${AI_TRAINING_BOTS.map((bot) => `User-agent: ${bot}`).join('\n')}\nDisallow: /\n`
    : '';
  return `User-agent: *\nAllow: /\n${training}\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

/** AS1.11: the owner's verification tags, for every page's `head`. Only allowlisted `meta` names. */
export function verificationMeta(search: SearchSettings): string {
  return Object.entries(search.verification)
    .filter((entry): entry is [VerificationSite, string] => typeof entry[1] === 'string')
    .map(
      ([site, token]) =>
        `<meta name="${VERIFICATION_META_NAMES[site]}" content="${escapeAttribute(token)}"/>`,
    )
    .join('');
}

/**
 * AS1.5: the first photo in a page's content, for its share image when it has none of its own. Skips the header,
 * navigation and footer (the logo), inline images and tiny ones (icons) when their size is given.
 */
export function firstContentImage(html: string, siteUrl: string): string | undefined {
  const content = html.replaceAll(/<(header|nav|footer)\b[\s\S]*?<\/\1>/gi, '');
  for (const match of content.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const src = /\ssrc="([^"]+)"/i.exec(tag)?.[1]?.replaceAll('&amp;', '&');
    if (!src || src.startsWith('data:')) {
      continue;
    }
    const width = Number(/\swidth="(\d+)"/i.exec(tag)?.[1] ?? '0');
    if (width > 0 && width < 200) {
      continue;
    }
    if (src.startsWith('https://')) {
      return src;
    }
    if (src.startsWith('/') && !src.startsWith('//')) {
      return `${siteUrl}${src}`;
    }
  }
  return undefined;
}

/** `og:locale` wants `en_GB`; a bare language (`en`) has no region, so it's left out. */
export function ogLocale(locale: string): string | undefined {
  const match = /^([a-z]{2,3})[-_]([A-Za-z]{2})$/.exec(locale);
  return match ? `${match[1]}_${match[2]!.toUpperCase()}` : undefined;
}
