/**
 * BUILDER-ENHANCEMENTS EN8: third-party embeds as kit components. Site code still can't write `<iframe>` or `<script>`
 * (`BANNED_CODE` in `@repo/shared/app`); these render the frame themselves, and only from an address they build out
 * of a parsed id on an allowlisted https host. Anything they can't parse renders nothing on the live site (a short
 * note in the preview), never a broken frame. The hosts they frame are `EMBED_FRAME_ORIGINS` in
 * `packages/shared/src/app/agent-rules.ts`, the sites' `frame-src` (`embeds.test.tsx` keeps the two in step).
 *
 * The prerender isolate is bare V8 (no `URL`), so links are read with the small parser below, which is also stricter
 * than `URL`: https only (or no scheme), no credentials, no port, a plain host name.
 */
import { type CSSProperties, useContext } from 'react';
import { KitContext } from './context';
import { forwardsSourceStamp } from './jsx-dev-runtime';

interface SourceStamp {
  'data-orngpages-src'?: string;
}

interface ParsedLink {
  host: string;
  /** Decoded path segments, without empty ones. */
  path: string[];
  params: ReadonlyMap<string, string>;
}

const LINK_RE = /^https:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i;
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value.replaceAll('+', ' '));
  } catch {
    return null;
  }
}

/** An https link (or one written without a scheme), or null. */
export function parseLink(input: unknown): ParsedLink | null {
  if (typeof input !== 'string') {
    return null;
  }
  let value = input.trim();
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what this refuses
  if (!value || value.length > 2048 || /[\s<>"'`\\\u0000-\u001f]/.test(value)) {
    return null;
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    value = `https://${value.replace(/^\/\//, '')}`;
  }
  const match = LINK_RE.exec(value);
  if (!match) {
    return null;
  }
  const host = match[1]!.toLowerCase();
  if (!HOST_RE.test(host)) {
    return null;
  }
  const path: string[] = [];
  for (const raw of match[2]!.split('/')) {
    if (!raw) continue;
    const segment = decode(raw);
    if (segment === null) return null;
    path.push(segment);
  }
  const params = new Map<string, string>();
  for (const pair of (match[3] ?? '').split('&')) {
    if (!pair) continue;
    const [rawKey = '', ...rest] = pair.split('=');
    const key = decode(rawKey);
    const val = decode(rest.join('='));
    if (key === null || val === null) return null;
    if (!params.has(key)) params.set(key, val);
  }
  return { host, path, params };
}

/** "Something the owner typed" (a title, an address): trimmed, single-line, bounded. */
function plainText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  // oxlint-disable-next-line no-control-regex -- line breaks and control characters become spaces
  const text = value.replaceAll(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return text && text.length <= max ? text : null;
}

// --- Maps -------------------------------------------------------------------------------------------------------

const GOOGLE_HOST_RE = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const MAPS_PB_RE = /^[\w!.:%*+-]{1,4000}$/;

/** The Google Maps embed address (no API key) for a place or address, or for a link copied from Google Maps. */
export function mapEmbedSrc(input: { query?: unknown; url?: unknown }): string | null {
  const query = plainText(input.query, 200);
  if (query && query.length >= 2) {
    return `https://www.google.com/maps?q=${encodeURIComponent(query)}&output=embed`;
  }
  const link = parseLink(input.url);
  if (!link || !GOOGLE_HOST_RE.test(link.host) || link.path[0] !== 'maps') {
    return null;
  }
  // "Share > Embed a map" gives /maps/embed?pb=…
  const pb = link.params.get('pb');
  if (link.path[1] === 'embed' && pb && MAPS_PB_RE.test(pb)) {
    return `https://www.google.com/maps/embed?pb=${pb}`;
  }
  // /maps/place/<name>/@…, /maps/search/<query>, /maps?q=<query>
  const named =
    link.path[1] === 'place' || link.path[1] === 'search' ? link.path[2] : link.params.get('q');
  const place = plainText(named, 200);
  return place && place.length >= 2 && !place.startsWith('@')
    ? `https://www.google.com/maps?q=${encodeURIComponent(place)}&output=embed`
    : null;
}

// --- Video ------------------------------------------------------------------------------------------------------

export interface VideoSource {
  provider: 'youtube' | 'vimeo';
  id: string;
  src: string;
  /** A YouTube Short: shown upright. */
  vertical: boolean;
}

const YOUTUBE_ID_RE = /^[\w-]{11}$/;
const VIMEO_ID_RE = /^\d{6,12}$/;
const VIMEO_HASH_RE = /^[0-9a-f]{6,20}$/i;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com', 'player.vimeo.com']);

/** "90", "90s", "1m30s", "1h2m3s" → seconds (capped at a day), else 0. */
function startSeconds(value: string | undefined): number {
  const match = value ? /^(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(value) : null;
  if (!match) {
    return 0;
  }
  const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return Math.min(seconds, 86_400);
}

function youtube(id: string, start: number, vertical: boolean): VideoSource {
  return {
    provider: 'youtube',
    id,
    // The privacy-enhanced host: no cookies until the visitor plays it.
    src: `https://www.youtube-nocookie.com/embed/${id}?rel=0${start ? `&start=${start}` : ''}`,
    vertical,
  };
}

function vimeo(id: string, hash: string | undefined): VideoSource {
  return {
    provider: 'vimeo',
    id,
    src: `https://player.vimeo.com/video/${id}?dnt=1${hash ? `&h=${hash}` : ''}`,
    vertical: false,
  };
}

/** A YouTube or Vimeo link (or a bare YouTube or Vimeo id), as the frame address to show it, or null. */
export function videoSource(input: unknown): VideoSource | null {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (YOUTUBE_ID_RE.test(raw) && !VIMEO_ID_RE.test(raw)) {
    return youtube(raw, 0, false);
  }
  if (VIMEO_ID_RE.test(raw)) {
    return vimeo(raw, undefined);
  }
  const link = parseLink(raw);
  if (!link) {
    return null;
  }
  const start = startSeconds(link.params.get('t') ?? link.params.get('start'));
  if (link.host === 'youtu.be') {
    const id = link.path[0];
    return id && YOUTUBE_ID_RE.test(id) ? youtube(id, start, false) : null;
  }
  if (YOUTUBE_HOSTS.has(link.host)) {
    const [first, second] = link.path;
    const id =
      first === 'watch'
        ? link.params.get('v')
        : first && ['embed', 'shorts', 'live', 'v'].includes(first)
          ? second
          : undefined;
    return id && YOUTUBE_ID_RE.test(id) ? youtube(id, start, first === 'shorts') : null;
  }
  if (VIMEO_HOSTS.has(link.host)) {
    // vimeo.com/<id>[/<hash>], /channels/<name>/<id>, /showcase/<n>/video/<id>, player.vimeo.com/video/<id>?h=<hash>
    const index = link.path.findIndex((segment) => VIMEO_ID_RE.test(segment));
    if (index < 0) {
      return null;
    }
    const hash = [link.params.get('h'), link.path[index + 1]].find(
      (value) => value !== undefined && VIMEO_HASH_RE.test(value),
    );
    return vimeo(link.path[index]!, hash);
  }
  return null;
}

// --- Booking ----------------------------------------------------------------------------------------------------

export interface BookingSource {
  provider: 'calendly' | 'cal';
  src: string;
}

const SLUG_RE = /^[\w.-]{1,100}$/;

/** A Calendly or Cal.com booking page, as the frame address for its inline calendar, or null. */
export function bookingSource(input: unknown): BookingSource | null {
  const link = parseLink(input);
  if (!link || link.path.length === 0 || !link.path.every((segment) => SLUG_RE.test(segment))) {
    return null;
  }
  const path = link.path.map(encodeURIComponent).join('/');
  if (link.host === 'calendly.com' || link.host === 'www.calendly.com') {
    // calendly.com/<name>, /<name>/<event>, and single-use links /d/<id>/<event>.
    return link.path.length <= 3
      ? {
          provider: 'calendly',
          src: `https://calendly.com/${path}?embed_type=Inline&hide_gdpr_banner=1`,
        }
      : null;
  }
  if (link.host === 'cal.com' || link.host === 'www.cal.com' || link.host === 'app.cal.com') {
    const host = link.host === 'app.cal.com' ? 'app.cal.com' : 'cal.com';
    return link.path.length <= 3 ? { provider: 'cal', src: `https://${host}/${path}` } : null;
  }
  return null;
}

// --- Instagram --------------------------------------------------------------------------------------------------

const INSTAGRAM_CODE_RE = /^[\w-]{5,40}$/;

/** One Instagram post or reel, as its official `/embed/` frame address (no embed.js), or null. */
export function instagramEmbedSrc(input: unknown): string | null {
  const link = parseLink(input);
  if (!link || !['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(link.host)) {
    return null;
  }
  // /p/<code>/, /reel/<code>/, /tv/<code>/, and /<user>/p/<code>/ as the app shares them.
  const index = link.path.findIndex((segment) => ['p', 'reel', 'reels', 'tv'].includes(segment));
  const code = index >= 0 ? link.path[index + 1] : undefined;
  const kind = link.path[index]?.startsWith('reel') ? 'reel' : 'p';
  return code && INSTAGRAM_CODE_RE.test(code)
    ? `https://www.instagram.com/${kind}/${code}/embed/`
    : null;
}

// --- Reviews ----------------------------------------------------------------------------------------------------

export interface ReviewsTarget {
  provider: 'Google' | 'Trustpilot' | 'Yelp' | 'Tripadvisor' | 'Facebook';
  href: string;
}

const REVIEW_HOSTS: readonly [ReviewsTarget['provider'], RegExp][] = [
  ['Google', /^(?:g\.page|maps\.app\.goo\.gl|search\.google\.com)$/],
  ['Google', GOOGLE_HOST_RE],
  ['Trustpilot', /^(?:[a-z]{2,3}\.|www\.)?trustpilot\.com$/],
  ['Yelp', /^(?:www\.|m\.)?yelp\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/],
  ['Tripadvisor', /^(?:www\.)?tripadvisor\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/],
  ['Facebook', /^(?:www\.|m\.)?facebook\.com$/],
];

/** A path segment encoded, keeping the characters map links use (`@51.5,-0.1,17z`) readable. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replaceAll(/%(?:40|2C|3A|21)/g, (escape) =>
    decodeURIComponent(escape),
  );
}

function rebuild(link: ParsedLink): string {
  const path = link.path.map(encodeSegment).join('/');
  const query = [...link.params]
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `https://${link.host}/${path}${query ? `?${query}` : ''}`;
}

/**
 * Where the business's reviews are read: a link to its Google, Trustpilot, Yelp, Tripadvisor or Facebook reviews,
 * or its Google Maps listing found by name and town. There's no official Google reviews widget, and third-party
 * widget scripts are off limits, so reviews are a link out (and `<MapEmbed>` of the place shows its rating).
 */
export function reviewsTarget(input: { url?: unknown; query?: unknown }): ReviewsTarget | null {
  const link = parseLink(input.url);
  if (link) {
    // Google's own hosts only count on their maps, search and review pages.
    const provider = REVIEW_HOSTS.find(([, pattern]) => pattern.test(link.host))?.[0];
    const googleSearchHost = provider === 'Google' && GOOGLE_HOST_RE.test(link.host);
    if (provider && (!googleSearchHost || ['maps', 'search'].includes(link.path[0] ?? ''))) {
      return { provider, href: rebuild(link) };
    }
    return null;
  }
  const query = plainText(input.query, 200);
  return query && query.length >= 2
    ? {
        provider: 'Google',
        href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
      }
    : null;
}

// --- Components -------------------------------------------------------------------------------------------------

const FRAME_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  border: 0,
};

function boxStyle(extra: CSSProperties): CSSProperties {
  return {
    position: 'relative',
    width: '100%',
    overflow: 'hidden',
    borderRadius: 'var(--radius-card, 0.75rem)',
    background: 'var(--c-surface, transparent)',
    ...extra,
  };
}

/** What an embed shows when its link can't be used: nothing on the live site, a calm note in the preview. */
function Unusable({ what, sourceStamp }: { what: string; sourceStamp?: string }) {
  const kit = useContext(KitContext);
  if (kit?.mode !== 'preview') {
    return null;
  }
  return (
    <div
      role="note"
      data-orngpages-src={sourceStamp}
      style={{
        padding: '1rem',
        border: '1px dashed var(--c-border, #d4d4d4)',
        borderRadius: 'var(--radius-card, 0.75rem)',
        color: 'var(--c-muted, #737373)',
        fontSize: 'var(--text-sm, 0.875rem)',
        textAlign: 'center',
      }}
    >
      {what}
    </div>
  );
}

interface FrameProps {
  src: string;
  title: string;
  sandbox: string;
  allow?: string;
  allowFullScreen?: boolean;
  box: CSSProperties;
  className?: string;
  sourceStamp?: string;
}

function Frame({
  src,
  title,
  sandbox,
  allow,
  allowFullScreen,
  box,
  className,
  sourceStamp,
}: FrameProps) {
  return (
    <div className={className} style={boxStyle(box)} data-orngpages-src={sourceStamp}>
      <iframe
        src={src}
        title={title}
        loading="lazy"
        // Some players (YouTube) refuse to play without knowing the site; the origin is all they get.
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox={sandbox}
        allow={allow}
        allowFullScreen={allowFullScreen}
        style={FRAME_STYLE}
      />
    </div>
  );
}

const VIEW_ONLY = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox';

export interface MapEmbedProps {
  /** An address or a place's name and town ("Rose Bakery, 12 High St, Leeds"). */
  query?: string;
  /** Same as `query`. */
  address?: string;
  /** A Google Maps link (a place, a search, or the address from Share > Embed a map), when there's no query. */
  url?: string;
  title?: string;
  className?: string;
}

/** A Google map of a place, without an API key. Give the element a height class to change its 16:9 shape. */
export function MapEmbed({
  query,
  address,
  url,
  title,
  className,
  'data-orngpages-src': sourceStamp,
}: MapEmbedProps & SourceStamp) {
  const place = plainText(query ?? address, 200);
  const src = mapEmbedSrc({ query: place, url });
  if (!src) {
    return <Unusable what="Map: add an address or a Google Maps link." sourceStamp={sourceStamp} />;
  }
  return (
    <Frame
      src={src}
      title={plainText(title, 120) ?? (place ? `Map of ${place}` : 'Map')}
      sandbox={VIEW_ONLY}
      allow="fullscreen"
      box={{
        aspectRatio: '16 / 9',
        minHeight: '18rem',
        border: '1px solid var(--c-border, #e5e5e5)',
      }}
      className={className}
      sourceStamp={sourceStamp}
    />
  );
}

export interface VideoEmbedProps {
  /** A YouTube or Vimeo link, or a bare video id. */
  url: string;
  title?: string;
  className?: string;
}

/** A YouTube (privacy-enhanced, no cookies until played) or Vimeo (do-not-track) video. */
export function VideoEmbed({
  url,
  title,
  className,
  'data-orngpages-src': sourceStamp,
}: VideoEmbedProps & SourceStamp) {
  const video = videoSource(url);
  if (!video) {
    return <Unusable what="Video: use a YouTube or Vimeo link." sourceStamp={sourceStamp} />;
  }
  return (
    <Frame
      src={video.src}
      title={
        plainText(title, 120) ?? (video.provider === 'youtube' ? 'YouTube video' : 'Vimeo video')
      }
      sandbox={`${VIEW_ONLY} allow-presentation`}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      box={
        video.vertical
          ? { aspectRatio: '9 / 16', maxWidth: '22rem', marginInline: 'auto', background: '#000' }
          : { aspectRatio: '16 / 9', background: '#000' }
      }
      className={className}
      sourceStamp={sourceStamp}
    />
  );
}

export interface BookingEmbedProps {
  /** The booking page: calendly.com/<name>[/<event>] or cal.com/<name>[/<event>]. */
  url: string;
  title?: string;
  /** In pixels (400 to 1200); 700 by default. */
  height?: number;
  className?: string;
}

/** A Calendly or Cal.com booking calendar, inline on the page. */
export function BookingEmbed({
  url,
  title,
  height = 700,
  className,
  'data-orngpages-src': sourceStamp,
}: BookingEmbedProps & SourceStamp) {
  const booking = bookingSource(url);
  if (!booking) {
    return <Unusable what="Booking: use a Calendly or Cal.com link." sourceStamp={sourceStamp} />;
  }
  const pixels = Number.isFinite(height) ? Math.min(Math.max(Math.round(height), 400), 1200) : 700;
  return (
    <Frame
      src={booking.src}
      title={
        plainText(title, 120) ??
        `Book a time on ${booking.provider === 'calendly' ? 'Calendly' : 'Cal.com'}`
      }
      sandbox={`${VIEW_ONLY} allow-forms`}
      allow="payment"
      box={{ height: `${pixels}px`, border: '1px solid var(--c-border, #e5e5e5)' }}
      className={className}
      sourceStamp={sourceStamp}
    />
  );
}

export interface InstagramEmbedProps {
  /** A post or reel link: instagram.com/p/<code>/ or instagram.com/reel/<code>/. */
  url: string;
  title?: string;
  className?: string;
}

/** One Instagram post, from Instagram's own embed page (no embed script). */
export function InstagramEmbed({
  url,
  title,
  className,
  'data-orngpages-src': sourceStamp,
}: InstagramEmbedProps & SourceStamp) {
  const src = instagramEmbedSrc(url);
  if (!src) {
    return <Unusable what="Instagram: use a link to one post." sourceStamp={sourceStamp} />;
  }
  return (
    <Frame
      src={src}
      title={plainText(title, 120) ?? 'Instagram post'}
      sandbox={VIEW_ONLY}
      box={{
        aspectRatio: '5 / 7',
        maxWidth: '33.75rem',
        marginInline: 'auto',
        border: '1px solid var(--c-border, #e5e5e5)',
      }}
      className={className}
      sourceStamp={sourceStamp}
    />
  );
}

export interface ReviewsLinkProps {
  /** The business's reviews page on Google (a Maps or g.page link), Trustpilot, Yelp, Tripadvisor or Facebook. */
  url?: string;
  /** Or the business's name and town, to open its Google Maps listing. */
  query?: string;
  label?: string;
  className?: string;
}

/** A link card to where the business's reviews are read. Quotes from reviews go in the page as testimonials. */
export function ReviewsLink({
  url,
  query,
  label,
  className,
  'data-orngpages-src': sourceStamp,
}: ReviewsLinkProps & SourceStamp) {
  const target = reviewsTarget({ url, query });
  if (!target) {
    return (
      <Unusable
        what="Reviews: use a Google, Trustpilot, Yelp, Tripadvisor or Facebook link."
        sourceStamp={sourceStamp}
      />
    );
  }
  return (
    <a
      href={target.href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      data-orngpages-src={sourceStamp}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.75rem',
        padding: '0.875rem 1.25rem',
        border: '1px solid var(--c-border, #e5e5e5)',
        borderRadius: 'var(--radius-card, 0.75rem)',
        background: 'var(--c-surface, transparent)',
        color: 'var(--c-fg, inherit)',
        fontWeight: 600,
        textDecoration: 'none',
      }}
    >
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden="true"
        focusable="false"
        fill="currentColor"
        style={{ color: 'var(--c-accent, #f59e0b)', flex: 'none' }}
      >
        <path d="M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95z" />
      </svg>
      <span>{plainText(label, 80) ?? `Read our reviews on ${target.provider}`}</span>
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        aria-hidden="true"
        focusable="false"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ color: 'var(--c-muted, currentColor)', flex: 'none' }}
      >
        <path d="M7 17 17 7M8 7h9v9" />
      </svg>
    </a>
  );
}

for (const component of [MapEmbed, VideoEmbed, BookingEmbed, InstagramEmbed, ReviewsLink]) {
  forwardsSourceStamp(component);
}
