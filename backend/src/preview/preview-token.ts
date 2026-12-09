import type { AppConfigService } from '../config/app-config.service';
import { createHmac, timingSafeEqual } from 'node:crypto';

/** How long a preview address works: at least this long, rounded up to the hour (so it stays the same all hour). */
const LIFETIME_MS = 12 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** Fixed widths in base32hex (`0-9a-v`): a 128-bit id, seconds since 1970 (35 bits, good until 3058), an 80-bit
 * HMAC. 49 characters, so `<label>--preview` (58) fits a DNS label's 63. */
const ID_LENGTH = 26;
const EXP_LENGTH = 7;
const SIG_LENGTH = 16;
const LABEL_RE = new RegExp(`^[0-9a-v]{${ID_LENGTH + EXP_LENGTH + SIG_LENGTH}}$`);

/** Lowercase base32hex: only `0-9a-v`, so a label never has uppercase, underscores or hyphens. */
function toBase32(value: bigint, length: number): string {
  return value.toString(32).padStart(length, '0');
}

function fromBase32(text: string): bigint {
  let value = 0n;
  for (const char of text) {
    value = value * 32n + BigInt(Number.parseInt(char, 32));
  }
  return value;
}

function sign(secret: string, id: string, exp: string): string {
  const mac = createHmac('sha256', `preview:${secret}`).update(`${id}.${exp}`).digest();
  return toBase32(BigInt(`0x${mac.subarray(0, 10).toString('hex')}`), SIG_LENGTH);
}

/**
 * PREVIEW-PLAN V1.2, DEPLOY-PLAN H4.3: the preview's host label, `<project id><expiry><signature>` in base32hex
 * (49 characters). The token lives in the host, not a cookie or query string, so every link and form inside the
 * site keeps it without any help, and a cross-site iframe needs no third-party cookie.
 */
export function previewLabel(
  projectId: string,
  secret: string,
  now = Date.now(),
): { label: string; expiresAt: Date } {
  const id = toBase32(BigInt(`0x${projectId.replaceAll('-', '')}`), ID_LENGTH);
  const expiresAt = new Date(Math.ceil((now + LIFETIME_MS) / HOUR_MS) * HOUR_MS);
  const exp = toBase32(BigInt(Math.floor(expiresAt.getTime() / 1000)), EXP_LENGTH);
  return { label: `${id}${exp}${sign(secret, id, exp)}`, expiresAt };
}

/** The project id a label grants, or null when it's malformed, forged or expired. DNS names are
 * case-insensitive, so the label is lowercased first. */
export function verifyPreviewLabel(label: string, secret: string, now = Date.now()): string | null {
  const normalized = label.toLowerCase();
  if (!LABEL_RE.test(normalized)) {
    return null;
  }
  const id = normalized.slice(0, ID_LENGTH);
  const exp = normalized.slice(ID_LENGTH, ID_LENGTH + EXP_LENGTH);
  const sig = normalized.slice(ID_LENGTH + EXP_LENGTH);
  const expected = Buffer.from(sign(secret, id, exp));
  if (!timingSafeEqual(expected, Buffer.from(sig)) || Number(fromBase32(exp)) * 1000 < now) {
    return null;
  }
  const hex = fromBase32(id).toString(16).padStart(32, '0');
  if (hex.length !== 32) {
    return null;
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The preview's signing secret: its own, or derived from TLS_ASK_SECRET. */
export function previewSecret(config: AppConfigService): string {
  const hosting = config.get('hosting');
  return hosting.PREVIEW_TOKEN_SECRET ?? `derived:${hosting.TLS_ASK_SECRET}`;
}

/**
 * What follows the label in a preview host. Production (no PREVIEW_ROOT_DOMAIN): `--preview.<ROOT_DOMAIN>`, one level
 * deep, so the `*.ROOT_DOMAIN` certificate covers it (DEPLOY-PLAN H4.3). Dev sets PREVIEW_ROOT_DOMAIN
 * (`preview.localhost`): `.<PREVIEW_ROOT_DOMAIN>`.
 */
export function previewHostSuffix(config: AppConfigService): string {
  const custom = config.get('hosting').PREVIEW_ROOT_DOMAIN;
  return (custom ? `.${custom}` : `--preview.${config.get('core').ROOT_DOMAIN}`).toLowerCase();
}

/** V2.2: the address the builder loads for a project (stable within the hour). Same scheme and port as the API. */
export function previewUrlFor(
  config: AppConfigService,
  projectId: string,
): { url: string; expiresAt: Date } {
  const { label, expiresAt } = previewLabel(projectId, previewSecret(config));
  const api = new URL(config.get('core').API_URL);
  return {
    url: `${api.protocol}//${label}${previewHostSuffix(config)}${api.port ? `:${api.port}` : ''}/`,
    expiresAt,
  };
}
