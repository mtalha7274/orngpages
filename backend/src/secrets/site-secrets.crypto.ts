import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * DYNAMIC-SITES-PLAN §16, DY4.1: the encryption behind `site_secrets`. AES-256-GCM, a random 12-byte IV per value, and
 * additional authenticated data `<projectId>:<name>:<keyVersion>`: a value moved to another site, renamed, or labelled
 * with another key version fails to decrypt instead of being used.
 */

export interface MasterKeys {
  keys: ReadonlyMap<string, Buffer>;
  current: string;
}

export interface Sealed {
  keyVersion: string;
  iv: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

const VERSION_RE = /^v\d{1,4}$/;

/** `v1:<base64>,v2:<base64>` and the current version; throws on anything malformed (checked at startup). */
export function parseMasterKeys(
  raw: string | undefined,
  current: string | undefined,
): MasterKeys | null {
  if (!raw?.trim()) {
    return null;
  }
  const keys = new Map<string, Buffer>();
  for (const entry of raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    const at = entry.indexOf(':');
    const version = entry.slice(0, at);
    const key = Buffer.from(entry.slice(at + 1), 'base64');
    if (at < 1 || !VERSION_RE.test(version)) {
      throw new Error('SITE_SECRETS_KEYS: each entry is v<number>:<base64 key>');
    }
    if (key.length !== 32) {
      throw new Error(
        `SITE_SECRETS_KEYS: key ${version} must be 32 bytes (openssl rand -base64 32)`,
      );
    }
    if (keys.has(version)) {
      throw new Error(`SITE_SECRETS_KEYS: ${version} is listed twice`);
    }
    keys.set(version, key);
  }
  const chosen = current?.trim() || [...keys.keys()].at(-1)!;
  if (!keys.has(chosen)) {
    throw new Error(
      `SITE_SECRETS_CURRENT (${chosen}) isn't one of the versions in SITE_SECRETS_KEYS`,
    );
  }
  return { keys, current: chosen };
}

export function secretAad(projectId: string, name: string, keyVersion: string): Buffer {
  return Buffer.from(`${projectId}:${name}:${keyVersion}`, 'utf8');
}

export function seal(master: MasterKeys, projectId: string, name: string, value: string): Sealed {
  const keyVersion = master.current;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', master.keys.get(keyVersion)!, iv);
  cipher.setAAD(secretAad(projectId, name, keyVersion));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { keyVersion, iv, ciphertext, authTag: cipher.getAuthTag() };
}

/** Throws when the key version is unknown or anything (value, site, name, version) was changed. */
export function open(master: MasterKeys, projectId: string, name: string, sealed: Sealed): string {
  const key = master.keys.get(sealed.keyVersion);
  if (!key) {
    throw new Error(`No master key ${sealed.keyVersion}`);
  }
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.iv);
  decipher.setAAD(secretAad(projectId, name, sealed.keyVersion));
  decipher.setAuthTag(sealed.authTag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
}

/** `rk_live_••••4f2a`: the key's kind and its last four characters. */
export function secretHint(value: string): string {
  const prefix = /^[a-z]+_(?:live_|test_)?/.exec(value)?.[0] ?? '';
  return `${prefix}••••${value.slice(-4)}`;
}
