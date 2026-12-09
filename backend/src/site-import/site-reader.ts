import { DAYS_OF_WEEK, type OpeningHours, type SocialNetwork } from '@repo/shared';
import { type CountryCode, findPhoneNumbersInText } from 'libphonenumber-js';
import { type DefaultTreeAdapterMap, parse } from 'parse5';

/**
 * SITE-IMPORT-PLAN I1: reads an owner's old website from its HTML, with no network calls (the importer fetches).
 * One pass per page: the text is read top to bottom as heading blocks (I1.8), facts come from structured data
 * first (I1.3), and image URLs are upgraded to the original file (I1.5).
 */

type Element = DefaultTreeAdapterMap['element'];
type ChildNode = DefaultTreeAdapterMap['childNode'];
type ParentNode = DefaultTreeAdapterMap['parentNode'];

export const PAGE_TEXT_CAP = 2_500;
export const TOTAL_TEXT_CAP = 10_000;
/** I1.6: a page with less readable text than this was probably built in the browser. */
export const THIN_PAGE_CHARS = 300;
const MIN_IMAGE_SIDE = 400;
const MAX_IMAGES = 12;

export interface PageImage {
  url: string;
  alt: string;
  /** The largest width the page offered, when it said; null after an upgrade to the original file. */
  width: number | null;
}

/** I1.8: a heading and what sits under it, in page order. */
export interface PageBlock {
  heading: string | null;
  level: number;
  text: string;
  images: PageImage[];
}

export interface ReadPage {
  url: string;
  title: string | null;
  description: string | null;
  blocks: PageBlock[];
  links: { href: string; text: string }[];
  jsonLd: unknown[];
  telLinks: string[];
  mailLinks: string[];
  ogImage: string | null;
  textLength: number;
}

const SKIP_ENTIRELY = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe']);
/** Site chrome: links and images are still collected (contact links live in footers), but not its text. */
const CHROME = new Set(['head', 'nav', 'header', 'footer', 'form', 'button', 'select']);
const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'li',
  'ul',
  'ol',
  'br',
  'tr',
  'table',
  'blockquote',
  'dd',
  'dt',
  'figure',
  'figcaption',
  'main',
  'aside',
  'address',
  'h4',
  'h5',
  'h6',
]);

function attr(element: Element, name: string): string | null {
  return element.attrs.find((entry) => entry.name === name)?.value ?? null;
}

function squash(text: string): string {
  return text
    .replaceAll(/[ \t\f\v ]+/g, ' ')
    .replaceAll(/ *\n[\n ]*/g, '\n')
    .trim();
}

function textOf(node: ParentNode | ChildNode): string {
  if (node.nodeName === '#text') {
    return (node as DefaultTreeAdapterMap['textNode']).value;
  }
  if ('childNodes' in node && !SKIP_ENTIRELY.has(node.nodeName)) {
    return node.childNodes.map((child) => textOf(child)).join(' ');
  }
  return '';
}

function resolve(href: string, base: string): string | null {
  try {
    const url = new URL(href.trim(), base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** I1.5: the original file behind a builder's resized copy. Null when the URL isn't one we know how to upgrade. */
export function originalImageUrl(src: string): string | null {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.hostname === 'static.wixstatic.com') {
    const match = /^(\/media\/[^/]+)\/v1\//.exec(url.pathname);
    return match ? `https://static.wixstatic.com${match[1]}` : null;
  }
  if (/\/wp-content\/uploads\//.test(url.pathname)) {
    const upgraded = url.pathname.replace(/-\d{2,5}x\d{2,5}(?=\.(?:jpe?g|png|webp)$)/i, '');
    if (upgraded !== url.pathname) {
      url.pathname = upgraded;
      url.search = '';
      return url.toString();
    }
    return null;
  }
  if (/(^|\.)squarespace-cdn\.com$|^static1\.squarespace\.com$/.test(url.hostname)) {
    url.search = '?format=2500w';
    return url.toString();
  }
  return null;
}

function largestFromSrcset(
  srcset: string,
  base: string,
): { url: string; width: number | null } | null {
  let best: { url: string; width: number | null } | null = null;
  for (const candidate of srcset.split(',')) {
    const [raw, descriptor] = candidate.trim().split(/\s+/);
    const url = raw ? resolve(raw, base) : null;
    if (!url) {
      continue;
    }
    const width = descriptor?.endsWith('w') ? Number.parseInt(descriptor, 10) : null;
    if (!best || (width ?? 0) > (best.width ?? 0)) {
      best = { url, width };
    }
  }
  return best;
}

const ICON_LIKE =
  /(^|[/_.-])(icon|favicon|sprite|pixel|spacer|blank|loader|badge|arrow)([/_.-]|$)/i;

function imageFrom(element: Element, base: string): PageImage | null {
  const srcset = attr(element, 'srcset') ?? attr(element, 'data-srcset');
  const fromSet = srcset ? largestFromSrcset(srcset, base) : null;
  const src = attr(element, 'src') ?? attr(element, 'data-src');
  const url = fromSet?.url ?? (src ? resolve(src, base) : null);
  if (!url || /\.svg(\?|$)/i.test(url) || ICON_LIKE.test(new URL(url).pathname)) {
    return null;
  }
  const declaredWidth = Number.parseInt(attr(element, 'width') ?? '', 10);
  const declaredHeight = Number.parseInt(attr(element, 'height') ?? '', 10);
  if ((declaredWidth > 0 && declaredWidth <= 2) || (declaredHeight > 0 && declaredHeight <= 2)) {
    return null; // a tracking pixel
  }
  const upgraded = originalImageUrl(url);
  const width = upgraded
    ? null
    : (fromSet?.width ??
      (Number.isFinite(declaredWidth) && declaredWidth > 0 ? declaredWidth : null));
  if (width !== null && width < MIN_IMAGE_SIDE) {
    return null;
  }
  return { url: upgraded ?? url, alt: squash(attr(element, 'alt') ?? ''), width };
}

function metaContent(root: ParentNode, key: string): string | null {
  let found: string | null = null;
  const visit = (node: ParentNode | ChildNode) => {
    if (found !== null) {
      return;
    }
    if (node.nodeName === 'meta') {
      const element = node;
      const name = (attr(element, 'property') ?? attr(element, 'name') ?? '').toLowerCase();
      if (name === key) {
        found = attr(element, 'content');
        return;
      }
    }
    if ('childNodes' in node) {
      node.childNodes.forEach(visit);
    }
  };
  visit(root);
  return found;
}

/** I1.4 / I1.8: one page, read top to bottom. */
export function readPage(html: string, pageUrl: string): ReadPage {
  const document = parse(html);
  const blocks: PageBlock[] = [{ heading: null, level: 1, text: '', images: [] }];
  const links: ReadPage['links'] = [];
  const jsonLd: unknown[] = [];
  const telLinks: string[] = [];
  const mailLinks: string[] = [];
  let title: string | null = null;

  const current = () => blocks.at(-1)!;
  const append = (text: string) => {
    current().text += text;
  };

  const walk = (node: ChildNode, inChrome: boolean) => {
    if (node.nodeName === '#text') {
      if (!inChrome) {
        append((node as DefaultTreeAdapterMap['textNode']).value);
      }
      return;
    }
    if (!('tagName' in node)) {
      return;
    }
    const element = node;
    const tag = element.tagName;
    if (tag === 'title') {
      title = squash(textOf(element)) || null;
      return;
    }
    if (tag === 'script') {
      if ((attr(element, 'type') ?? '').toLowerCase() === 'application/ld+json') {
        try {
          jsonLd.push(
            JSON.parse(
              element.childNodes
                .map((child) =>
                  child.nodeName === '#text'
                    ? (child as DefaultTreeAdapterMap['textNode']).value
                    : '',
                )
                .join(''),
            ),
          );
        } catch {
          // Malformed structured data is common; the page's text still counts.
        }
      }
      return;
    }
    if (SKIP_ENTIRELY.has(tag)) {
      return;
    }
    if (tag === 'a') {
      const href = attr(element, 'href') ?? '';
      if (/^tel:/i.test(href)) {
        telLinks.push(decodeURIComponent(href.slice(4)).trim());
      } else if (/^mailto:/i.test(href)) {
        mailLinks.push(decodeURIComponent(href.slice(7).split('?')[0] ?? '').trim());
      } else {
        const resolved = resolve(href, pageUrl);
        if (resolved) {
          links.push({ href: resolved, text: squash(textOf(element)).slice(0, 80) });
        }
      }
    }
    if (tag === 'img' || tag === 'source') {
      const image = imageFrom(element, pageUrl);
      if (image) {
        current().images.push(image);
      }
      return;
    }
    const heading = /^h([1-3])$/.exec(tag);
    if (heading && !inChrome) {
      const text = squash(textOf(element));
      if (text) {
        blocks.push({
          heading: text.slice(0, 160),
          level: Number(heading[1]),
          text: '',
          images: [],
        });
        return;
      }
    }
    const chrome = inChrome || CHROME.has(tag);
    if (BLOCK_TAGS.has(tag) && !chrome) {
      append('\n');
    }
    for (const child of element.childNodes) {
      walk(child, chrome);
    }
    if (BLOCK_TAGS.has(tag) && !chrome) {
      append('\n');
    }
  };
  for (const child of document.childNodes) {
    walk(child, false);
  }

  for (const block of blocks) {
    block.text = squash(block.text);
  }
  const cleaned = blocks.filter((block) => block.heading || block.text || block.images.length > 0);
  const ogImage = metaContent(document, 'og:image');
  return {
    url: pageUrl,
    title,
    description: metaContent(document, 'og:description') ?? metaContent(document, 'description'),
    blocks: cleaned,
    links,
    jsonLd,
    telLinks: [...new Set(telLinks.filter(Boolean))],
    mailLinks: [
      ...new Set(mailLinks.filter((email) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email))),
    ],
    ogImage: ogImage ? resolve(ogImage, pageUrl) : null,
    textLength: cleaned.reduce(
      (sum, block) => sum + (block.heading?.length ?? 0) + block.text.length,
      0,
    ),
  };
}

/** The `<loc>` page URLs in a sitemap (or the child sitemaps of a sitemap index). */
export function sitemapLocations(xml: string): { pages: string[]; sitemaps: string[] } {
  const locations = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((match) =>
    match[1]!.replaceAll('&amp;', '&'),
  );
  return /<sitemapindex[\s>]/i.test(xml)
    ? { pages: [], sitemaps: locations }
    : { pages: locations, sitemaps: [] };
}

const PAGE_KEYWORDS: [RegExp, number][] = [
  [/about|story|who-we-are|our-team|team/, 5],
  [/service|what-we-do|treatment|repair|install|clean/, 6],
  [/menu|price|pricing|rates|cost|packages/, 6],
  [/gallery|portfolio|our-work|projects|photos/, 4],
  [/contact|location|find-us|hours|visit/, 5],
  [/faq|questions/, 3],
  [/review|testimonial/, 3],
  [/book|appointment|quote|estimate/, 3],
  [/area|areas-we-serve|service-area/, 3],
];
const SKIP_PATHS =
  /\/(wp-admin|wp-login|cart|checkout|account|login|signin|register|feed|tag|tags|category|author|search|privacy|terms|cookie|legal|sitemap)(\/|$)|\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|xml)$/i;

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

/** I1.2: up to `limit` more pages on the same site, the ones most likely to carry what the new site needs. */
export function rankPages(
  homeUrl: string,
  candidates: { href: string; text: string }[],
  limit = 5,
): string[] {
  const home = new URL(homeUrl);
  const scored = new Map<string, number>();
  for (const { href, text } of candidates) {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (bareHost(url.hostname) !== bareHost(home.hostname) || SKIP_PATHS.test(url.pathname)) {
      continue;
    }
    url.hash = '';
    url.search = '';
    const key = url.toString().replace(/\/$/, '');
    if (key === home.toString().replace(/\/$/, '') || url.pathname === '/') {
      continue;
    }
    const haystack = `${url.pathname.toLowerCase()} ${text.toLowerCase()}`;
    const depth = url.pathname.split('/').filter(Boolean).length;
    let score = 0;
    for (const [pattern, weight] of PAGE_KEYWORDS) {
      if (pattern.test(haystack)) {
        score += weight;
      }
    }
    score -= Math.max(0, depth - 1) * 2;
    scored.set(key, Math.max(scored.get(key) ?? Number.NEGATIVE_INFINITY, score));
  }
  return [...scored.entries()]
    .filter(([, score]) => score > 0)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([url]) => url);
}

// ── Facts (I1.3) ───────────────────────────────────────────────────────────────────────────────────────────

export interface FactAddress {
  line1: string;
  city: string;
  region: string;
  postalCode: string;
  country: string | null;
  text: string;
}

export interface SiteFacts {
  name: string | null;
  phone: string | null;
  email: string | null;
  address: FactAddress | null;
  hours: OpeningHours[];
  /** Hours as the site wrote them, when they couldn't be turned into `hours`. */
  hoursText: string | null;
  logo: string | null;
  socials: Partial<Record<SocialNetwork, string>>;
  /** Where each fact came from: `json-ld`, `link` or `text`. */
  sources: Record<string, 'json-ld' | 'link' | 'text'>;
}

const NOT_A_BUSINESS =
  /^(WebSite|WebPage|BreadcrumbList|ImageObject|Person|SiteNavigationElement|ItemList|ListItem|SearchAction|ReadAction|Article|BlogPosting|CollectionPage|FAQPage|Question|Answer|Product|Offer|Review|AggregateRating|VideoObject|ContactPoint|PostalAddress|GeoCoordinates|OpeningHoursSpecification)$/;

function flattenLd(value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    value.forEach((item) => flattenLd(item, out));
  } else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    out.push(record);
    if (record['@graph']) {
      flattenLd(record['@graph'], out);
    }
  }
  return out;
}

function ldTypes(record: Record<string, unknown>): string[] {
  const type = record['@type'];
  return (Array.isArray(type) ? type : [type]).filter(
    (entry): entry is string => typeof entry === 'string',
  );
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const DAY_NAMES: Record<string, (typeof DAYS_OF_WEEK)[number]> = {
  monday: 'mon',
  mo: 'mon',
  tuesday: 'tue',
  tu: 'tue',
  wednesday: 'wed',
  we: 'wed',
  thursday: 'thu',
  th: 'thu',
  friday: 'fri',
  fr: 'fri',
  saturday: 'sat',
  sa: 'sat',
  sunday: 'sun',
  su: 'sun',
};

function dayOf(value: string): (typeof DAYS_OF_WEEK)[number] | null {
  return (
    DAY_NAMES[
      value
        .replace(/^https?:\/\/schema\.org\//i, '')
        .trim()
        .toLowerCase()
    ] ?? null
  );
}

function time(value: unknown): string | null {
  const match = typeof value === 'string' ? /^(\d{1,2}):(\d{2})/.exec(value.trim()) : null;
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  return hours <= 23 ? `${String(hours).padStart(2, '0')}:${match[2]}` : null;
}

function hoursFromLd(business: Record<string, unknown>): {
  hours: OpeningHours[];
  text: string | null;
} {
  const byDay = new Map<string, OpeningHours>();
  for (const spec of flattenLd(business.openingHoursSpecification)) {
    const days = (Array.isArray(spec.dayOfWeek) ? spec.dayOfWeek : [spec.dayOfWeek])
      .map((day) => (typeof day === 'string' ? dayOf(day) : null))
      .filter((day): day is (typeof DAYS_OF_WEEK)[number] => day !== null);
    const open = time(spec.opens);
    const close = time(spec.closes);
    for (const day of days) {
      byDay.set(
        day,
        open && close && !(open === '00:00' && close === '00:00')
          ? { day, open, close, closed: false }
          : { day, closed: true },
      );
    }
  }
  // `openingHours: "Mo-Fr 09:00-17:00"` (the short form).
  const short = business.openingHours;
  const lines = (Array.isArray(short) ? short : [short]).filter(
    (line): line is string => typeof line === 'string',
  );
  for (const line of lines) {
    const match =
      /^([A-Za-z]{2})(?:-([A-Za-z]{2}))?(?:,[A-Za-z, -]+)?\s+(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(
        line.trim(),
      );
    const from = match ? dayOf(match[1]!) : null;
    const to = match?.[2] ? dayOf(match[2]) : from;
    const open = time(match?.[3]);
    const close = time(match?.[4]);
    if (!from || !to || !open || !close) {
      continue;
    }
    const start = DAYS_OF_WEEK.indexOf(from);
    const end = DAYS_OF_WEEK.indexOf(to);
    for (let index = start; index <= (end >= start ? end : end + 7); index += 1) {
      const day = DAYS_OF_WEEK[index % 7]!;
      byDay.set(day, { day, open, close, closed: false });
    }
  }
  const hours = DAYS_OF_WEEK.flatMap((day) => (byDay.has(day) ? [byDay.get(day)!] : []));
  return {
    hours,
    text: hours.length === 0 && lines.length > 0 ? lines.join('; ').slice(0, 200) : null,
  };
}

const SOCIAL_HOSTS: [RegExp, SocialNetwork][] = [
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(facebook|fb)\.com$/, 'facebook'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)(x|twitter)\.com$/, 'x'],
  [/(^|\.)linkedin\.com$/, 'linkedin'],
  [/(^|\.)yelp\.[a-z.]+$/, 'yelp'],
  [/^(g\.page|maps\.app\.goo\.gl|maps\.google\.[a-z.]+|www\.google\.[a-z.]+)$/, 'google'],
];

/** The social network a profile link belongs to, or null. Share buttons (`/sharer`, `/intent`) aren't profiles. */
export function socialNetworkOf(link: string): SocialNetwork | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || /\/(sharer|share|intent|plugins|dialog)/i.test(url.pathname)) {
    return null;
  }
  if (url.pathname === '/' || url.pathname === '') {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host.startsWith('www.google.') && !url.pathname.startsWith('/maps')) {
    return null;
  }
  return SOCIAL_HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
}

const COUNTRY_BY_TLD: Record<string, CountryCode> = {
  uk: 'GB',
  au: 'AU',
  ca: 'CA',
  nz: 'NZ',
  ie: 'IE',
  in: 'IN',
  pk: 'PK',
  za: 'ZA',
  de: 'DE',
  fr: 'FR',
  es: 'ES',
  it: 'IT',
  nl: 'NL',
  ae: 'AE',
  sg: 'SG',
};

function countryFor(host: string, address: FactAddress | null): CountryCode {
  if (address?.country && /^[A-Z]{2}$/.test(address.country)) {
    return address.country as CountryCode;
  }
  return COUNTRY_BY_TLD[host.split('.').at(-1) ?? ''] ?? 'US';
}

/** I1.3: the business's facts, in order of trust: JSON-LD, then `tel:`/`mailto:` links, then the page text. */
export function extractFacts(pages: ReadPage[], homeUrl: string): SiteFacts {
  const facts: SiteFacts = {
    name: null,
    phone: null,
    email: null,
    address: null,
    hours: [],
    hoursText: null,
    logo: null,
    socials: {},
    sources: {},
  };
  const set = <K extends keyof SiteFacts>(
    key: K,
    value: SiteFacts[K],
    source: 'json-ld' | 'link' | 'text',
  ) => {
    facts[key] = value;
    facts.sources[key] = source;
  };

  const businesses = pages
    .flatMap((page) => flattenLd(page.jsonLd))
    .filter((record) => {
      const types = ldTypes(record);
      return types.length > 0 && !types.every((type) => NOT_A_BUSINESS.test(type));
    })
    .toSorted(
      (a, b) =>
        Number(Boolean(b.telephone || b.address)) - Number(Boolean(a.telephone || a.address)),
    );
  const business = businesses[0];
  if (business) {
    const name = str(business.name);
    if (name) {
      set('name', name.slice(0, 80), 'json-ld');
    }
    const phone = str(business.telephone);
    if (phone) {
      set('phone', phone, 'json-ld');
    }
    const email = str(business.email)?.replace(/^mailto:/i, '');
    if (email) {
      set('email', email, 'json-ld');
    }
    const address = flattenLd(business.address)[0];
    if (address) {
      const line1 = str(address.streetAddress);
      const city = str(address.addressLocality);
      const region = str(address.addressRegion);
      const postalCode = str(address.postalCode);
      const countryRaw = address.addressCountry;
      const country =
        str(countryRaw) ?? str((countryRaw as Record<string, unknown> | undefined)?.name ?? null);
      const text = [line1, city, region, postalCode].filter(Boolean).join(', ');
      if (text) {
        set(
          'address',
          {
            line1: line1 ?? '',
            city: city ?? '',
            region: region ?? '',
            postalCode: postalCode ?? '',
            country: country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null,
            text,
          },
          'json-ld',
        );
      }
    }
    const { hours, text } = hoursFromLd(business);
    if (hours.length > 0) {
      set('hours', hours, 'json-ld');
    } else if (text) {
      set('hoursText', text, 'json-ld');
    }
    const logo = business.logo;
    const logoUrl = str(logo) ?? str((logo as Record<string, unknown> | undefined)?.url ?? null);
    if (logoUrl) {
      set('logo', resolve(logoUrl, homeUrl), 'json-ld');
    }
    const sameAs = (Array.isArray(business.sameAs) ? business.sameAs : [business.sameAs]).filter(
      (link): link is string => typeof link === 'string',
    );
    for (const link of sameAs) {
      const network = socialNetworkOf(link);
      if (network && !facts.socials[network]) {
        facts.socials[network] = link;
      }
    }
  }

  const tel = pages.flatMap((page) => page.telLinks)[0];
  if (!facts.phone && tel) {
    set('phone', tel, 'link');
  }
  const mail = pages.flatMap((page) => page.mailLinks)[0];
  if (!facts.email && mail) {
    set('email', mail, 'link');
  }
  for (const link of pages.flatMap((page) => page.links)) {
    const network = socialNetworkOf(link.href);
    if (network && !facts.socials[network]) {
      facts.socials[network] = link.href;
    }
  }
  if (!facts.phone) {
    const host = new URL(homeUrl).hostname;
    const text = pages.flatMap((page) => page.blocks.map((block) => block.text)).join('\n');
    const found = findPhoneNumbersInText(text, countryFor(host, facts.address))[0];
    if (found) {
      set('phone', found.number.formatInternational(), 'text');
    }
  }
  if (!facts.name) {
    const home = pages[0];
    const siteName = home?.title?.split(/\s[|–—-]\s/)[0]?.trim();
    if (siteName) {
      set('name', siteName.slice(0, 80), 'text');
    }
  }
  return facts;
}

// ── What the build model reads (I4.3) ──────────────────────────────────────────────────────────────────────

/** A page as Markdown: each block's heading, its text, and `[photo: …]` where a photo sat, capped per page. */
export function pageMarkdown(page: ReadPage, cap = PAGE_TEXT_CAP): string {
  const parts: string[] = [];
  for (const block of page.blocks) {
    if (block.heading) {
      parts.push(`${'#'.repeat(Math.min(block.level + 1, 4))} ${block.heading}`);
    }
    if (block.text) {
      parts.push(block.text);
    }
    for (const image of block.images.slice(0, 4)) {
      parts.push(`[photo: ${image.alt || 'no description'}]`);
    }
  }
  const markdown = parts.join('\n');
  return markdown.length > cap ? `${markdown.slice(0, cap)}…` : markdown;
}

/** Every distinct image across the pages, home page first, then by size; at most 12 (I1.5). */
export function collectImages(pages: ReadPage[]): (PageImage & { page: string })[] {
  const seen = new Set<string>();
  const all: (PageImage & { page: string; order: number })[] = [];
  pages.forEach((page, pageIndex) => {
    for (const block of page.blocks) {
      for (const image of block.images) {
        if (!seen.has(image.url)) {
          seen.add(image.url);
          all.push({ ...image, page: page.url, order: pageIndex });
        }
      }
    }
  });
  return all
    .toSorted((a, b) => a.order - b.order || (b.width ?? 10_000) - (a.width ?? 10_000))
    .slice(0, MAX_IMAGES)
    .map(({ order: _order, ...image }) => image);
}
