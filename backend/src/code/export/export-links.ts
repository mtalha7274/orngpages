import { createHash, randomBytes } from 'node:crypto';
import { EXPORT_FORMAT_VERSION } from './export-tree';

/**
 * CODE-EXPORT-PLAN CE3.2, CE3.3: where a built download is kept, and the one-time links that hand it to the browser.
 */

/** CE3.2: a built zip is reused for a day. */
export const EXPORT_CACHE_TTL_SECONDS = 24 * 60 * 60;
/** CE3.3: a download link works once, within two minutes. */
export const EXPORT_LINK_TTL_SECONDS = 120;
/** CE3.2: 10 downloads (and 10 builds) a project an hour, 30 an account. */
export const EXPORT_LIMITS = { perProjectHour: 10, perAccountHour: 30 } as const;

/**
 * CE3.2: the private `sites` bucket (never the public assets bucket behind `ASSETS_PUBLIC_BASE_URL`), under the
 * project's own folder, so the project purge (`sites/<id>/`) removes it. `_exports` can't be a deployment id (a UUID),
 * so the sites host never serves it.
 */
export const EXPORT_CACHE_BUCKET = 'sites' as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function exportCacheKey(projectId: string, versionId: string): string {
  if (!UUID.test(projectId) || !UUID.test(versionId)) {
    throw new Error('exportCacheKey: ids must be UUIDs');
  }
  return `sites/${projectId}/_exports/${versionId}-f${EXPORT_FORMAT_VERSION}.zip`;
}

/** Redis: the project's current cached download (its key, version and the dialog's info). */
export function exportCacheRedisKey(projectId: string): string {
  return `code-export:cache:${projectId}`;
}

/** A random link token: 32 bytes, URL-safe. Only its hash is a Redis key, so a key listing never shows a usable link. */
export function newLinkToken(): string {
  return randomBytes(32).toString('base64url');
}

export function linkRedisKey(token: string): string {
  return `code-export:link:${createHash('sha256').update(token).digest('hex')}`;
}

/** What a link stands for: bound to the user who asked and the version they saw. */
export interface ExportLinkGrant {
  userId: string;
  projectId: string;
  versionId: string;
  cacheKey: string;
  fileName: string;
  /** Set when our team made the link while signed in as the owner (audited, CE3.4). */
  impersonationId?: string | null;
}

interface LinkRedis {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  getdel(key: string): Promise<string | null>;
}

export async function storeLink(redis: LinkRedis, grant: ExportLinkGrant): Promise<string> {
  const token = newLinkToken();
  await redis.set(linkRedisKey(token), JSON.stringify(grant), 'EX', EXPORT_LINK_TTL_SECONDS);
  return token;
}

/** Single use: the first read deletes it. A malformed, expired or used token is null. */
export async function consumeLink(
  redis: LinkRedis,
  token: string,
): Promise<ExportLinkGrant | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }
  const raw = await redis.getdel(linkRedisKey(token));
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as ExportLinkGrant;
  } catch {
    return null;
  }
}
