import type { Theme } from '@repo/shared';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

/** A file of the published site whose body may be binary (icons). */
export interface SiteFile {
  path: string;
  contentType: string;
  body: string | Buffer;
}

export interface Favicons {
  files: SiteFile[];
  /** The `<link>` tags for every page's `head`. */
  links: string;
}

const MAX_LOGO_BYTES = 5_000_000;

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** The initials on the theme's main colour; also the fallback when a logo can't be read. */
export function initialsSvg(name: string, theme: Theme): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${theme.colors.primary}"/><text x="32" y="41" font-family="Liberation Sans, DejaVu Sans, Arial, Helvetica, sans-serif" font-size="26" font-weight="700" text-anchor="middle" fill="${theme.colors.primaryForeground}">${escapeXml(initials(name))}</text></svg>`;
}

/** A short version of an icon's bytes for its link, so a new icon is fetched rather than taken from a cache. */
function version(body: string | Buffer): string {
  return createHash('sha1').update(body).digest('hex').slice(0, 10);
}

/** A `.ico` holding one PNG (every browser and Google read PNG inside ICO). */
function icoFromPng(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(size >= 256 ? 0 : size, 6);
  header.writeUInt8(size >= 256 ? 0 : size, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, png]);
}

async function fetchLogo(url: string, allowedPrefixes: readonly string[]): Promise<Buffer | null> {
  // Only our own asset storage and the stock library: the worker never fetches a URL anywhere else.
  if (!allowedPrefixes.some((prefix) => url.startsWith(prefix))) {
    return null;
  }
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
    if (!response.ok) {
      return null;
    }
    const body = Buffer.from(await response.arrayBuffer());
    return body.length > 0 && body.length <= MAX_LOGO_BYTES ? body : null;
  } catch {
    return null;
  }
}

/**
 * ANALYTICS-SEO-PLAN AS1.2: real favicon files Google can crawl (`/favicon.ico`, `/favicon.svg`,
 * `/apple-touch-icon.png`) instead of a `data:` URL it ignores. The logo padded to a square when there is one, else the
 * initials. Any failure falls back to the initials SVG alone.
 */
export async function renderFavicons(input: {
  name: string;
  theme: Theme;
  logoUrl?: string;
  allowedPrefixes: readonly string[];
}): Promise<Favicons> {
  const svg = initialsSvg(input.name, input.theme);
  const svgFile: SiteFile = { path: 'favicon.svg', contentType: 'image/svg+xml', body: svg };
  const svgLink = `<link rel="icon" href="/favicon.svg?v=${version(svg)}" type="image/svg+xml"/>`;
  try {
    const logo = input.logoUrl ? await fetchLogo(input.logoUrl, input.allowedPrefixes) : null;
    const source = logo ?? Buffer.from(svg);
    const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
    const icon = await sharp(source, { density: 300 })
      .resize(48, 48, { fit: 'contain', background: transparent })
      .png()
      .toBuffer();
    // Apple's icon has no transparency: the logo sits on white with some room around it.
    const touch = await sharp(source, { density: 300 })
      .resize(logo ? 150 : 180, logo ? 150 : 180, { fit: 'contain', background: transparent })
      .extend(
        logo
          ? { top: 15, bottom: 15, left: 15, right: 15, background: '#ffffff' }
          : { top: 0, bottom: 0, left: 0, right: 0, background: '#ffffff' },
      )
      .flatten({ background: logo ? '#ffffff' : input.theme.colors.primary })
      .png()
      .toBuffer();
    const files: SiteFile[] = [
      { path: 'favicon.ico', contentType: 'image/x-icon', body: icoFromPng(icon, 48) },
      { path: 'apple-touch-icon.png', contentType: 'image/png', body: touch },
    ];
    // Versioned links (2026-12-13): a new icon is a new address, so browsers and the CDN don't keep the old one.
    const links = [
      `<link rel="icon" href="/favicon.ico?v=${version(icon)}" sizes="48x48"/>`,
      logo ? '' : svgLink,
      `<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${version(touch)}"/>`,
    ].join('');
    return { files: logo ? files : [svgFile, ...files], links };
  } catch {
    return { files: [svgFile], links: svgLink };
  }
}
