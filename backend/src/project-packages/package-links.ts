import { randomBytes } from 'node:crypto';
import { PACKAGE_ASSET_SCHEME } from '@repo/shared';

/**
 * SELF-HOSTED-TO-HOSTED OS6.13: the asset mapper. Image links are absolute (`<ASSETS_PUBLIC_BASE_URL>/assets/<projectId>
 * /<assetId>/1600.webp`), so moved as they are they'd point at the old install (on a laptop: `http://localhost:9000/…`),
 * be blocked by the live site's CSP and be missed by the own-uploads check. The export writes each of the project's own
 * links as `orngpages-asset:<assetId>/<file>`; the import gives every image a new id and writes the links back at its own
 * address. Ids (records, visitor accounts, visitor files, images) are new on arrival too, and every reference to one in
 * the data follows.
 */

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const escapeRe = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

function trimBase(base: string): string {
  return base.replace(/\/+$/, '');
}

/** Every string in a JSON value through `map`; keys stay as they are. Returns a new value. */
export function mapStrings(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === 'string') return map(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, map));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      // Never let a package set a prototype through a key.
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key] = mapStrings(item, map);
    }
    return out;
  }
  return value;
}

/** Export: this project's image links as `orngpages-asset:<assetId>/<file>`. */
export function toPackageLinks(text: string, assetsBaseUrl: string, projectId: string): string {
  const prefix = `${trimBase(assetsBaseUrl)}/assets/${projectId}/`;
  return text.includes(prefix) ? text.replaceAll(prefix, PACKAGE_ASSET_SCHEME) : text;
}

/** Export: links to images of other projects (they stay behind), counted once each. */
export function foreignImageLinks(
  texts: Iterable<string>,
  assetsBaseUrl: string,
  projectId: string,
): Set<string> {
  const base = trimBase(assetsBaseUrl);
  const pattern = new RegExp(`${escapeRe(base)}/assets/([0-9a-f-]{36})/[^"'\`\\s)?#<>]+`, 'gi');
  const found = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(pattern)) {
      if (match[1]!.toLowerCase() !== projectId.toLowerCase()) found.add(match[0]);
    }
  }
  return found;
}

/** The asset ids a text links to through `orngpages-asset:`. */
export function packageLinkIds(text: string): Set<string> {
  const pattern = new RegExp(`${escapeRe(PACKAGE_ASSET_SCHEME)}([0-9a-f-]{36})/`, 'gi');
  return new Set([...text.matchAll(pattern)].map((match) => match[1]!.toLowerCase()));
}

/**
 * Import: each `orngpages-asset:<oldId>/` back to `<base>/assets/<projectId>/<newId>/`. A link to an image the package
 * doesn't hold is left as it is and counted in `missing` (it would show as a broken image; the import says so).
 */
export function fromPackageLinks(
  text: string,
  assetIds: ReadonlyMap<string, string>,
  assetsBaseUrl: string,
  projectId: string,
  missing?: Set<string>,
): string {
  if (!text.includes(PACKAGE_ASSET_SCHEME)) return text;
  const pattern = new RegExp(`${escapeRe(PACKAGE_ASSET_SCHEME)}([0-9a-f-]{36})/`, 'gi');
  const base = `${trimBase(assetsBaseUrl)}/assets/${projectId}/`;
  return text.replace(pattern, (whole, id: string) => {
    const next = assetIds.get(id.toLowerCase());
    if (!next) {
      missing?.add(id.toLowerCase());
      return whole;
    }
    return `${base}${next}/`;
  });
}

/** Import: every id the package gave a new one replaced, wherever it appears in a string (relations, file links). */
export function remapIdsIn(text: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return text;
  return text.replace(UUID_RE, (id) => ids.get(id.toLowerCase()) ?? id);
}

/**
 * A UUIDv7 for the moment `ms`. Visitor accounts and their uploads are keyed by UUIDv7, whose first 48 bits are when
 * they were made (Users shows "Joined" from it), so a new id for an old account keeps its date.
 */
export function uuidv7At(ms: number): string {
  const bytes = randomBytes(16);
  const time = BigInt(Math.max(0, Math.min(Math.floor(ms), 2 ** 48 - 1)));
  for (let index = 0; index < 6; index += 1) {
    bytes[index] = Number((time >> BigInt(8 * (5 - index))) & 0xffn);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** When a UUIDv7 was made (ms), or null for another kind of id. */
export function uuidv7Time(id: string): number | null {
  const hex = id.replaceAll('-', '');
  if (hex.length !== 32 || hex[12] !== '7') return null;
  const ms = Number.parseInt(hex.slice(0, 12), 16);
  return Number.isFinite(ms) ? ms : null;
}
