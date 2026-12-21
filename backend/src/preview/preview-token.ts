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

/**
 * TEAMS-PLAN TM1.2: the project's `previewEpoch` is part of what's signed; 0 signs as before it existed, so the
 * addresses handed out then keep working.
 */
function sign(secret: string, id: string, exp: string, epoch: number): string {
  const payload = epoch === 0 ? `${id}.${exp}` : `${id}.${exp}.${epoch}`;
  const mac = createHmac('sha256', `preview:${secret}`).update(payload).digest();
  return toBase32(BigInt(`0x${mac.subarray(0, 10).toString('hex')}`), SIG_LENGTH);
}

/** What every preview address of a project begins with (EXTERNAL-BACKEND-PLAN EB6.4), and no other project's does. */
export function previewIdLabel(projectId: string): string {
  return toBase32(BigInt(`0x${projectId.replaceAll('-', '')}`), ID_LENGTH);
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
  epoch = 0,
): { label: string; expiresAt: Date } {
  const id = previewIdLabel(projectId);
  const expiresAt = new Date(Math.ceil((now + LIFETIME_MS) / HOUR_MS) * HOUR_MS);
  const exp = toBase32(BigInt(Math.floor(expiresAt.getTime() / 1000)), EXP_LENGTH);
  return { label: `${id}${exp}${sign(secret, id, exp, epoch)}`, expiresAt };
}

/** What can run a query: a `DataSource`, an `EntityManager` or the app database service. */
export interface PreviewDb {
  query<T = unknown>(sql: string, parameters?: unknown[]): Promise<T>;
}

/** A project's current preview epoch (0 for one that's gone: its address is refused when it's loaded anyway). */
export async function previewEpochOf(db: PreviewDb, projectId: string): Promise<number> {
  const rows = await db.query<{ previewEpoch: number }[]>(
    `SELECT "previewEpoch" FROM projects WHERE id = $1`,
    [projectId],
  );
  return rows[0]?.previewEpoch ?? 0;
}

/**
 * TEAMS-PLAN TM1.2: ends every preview address of the project handed out so far (someone was removed from it, or it
 * moved to another account). The next address the builder asks for works.
 */
export async function bumpPreviewEpoch(db: PreviewDb, projectId: string): Promise<void> {
  await db.query(`UPDATE projects SET "previewEpoch" = "previewEpoch" + 1 WHERE id = $1`, [
    projectId,
  ]);
}

/** The project id a label grants, or null when it's malformed, forged, expired, or from before the project's
 * current preview epoch (`epochOf`, read only for a well-formed, unexpired label). DNS names are case-insensitive,
 * so the label is lowercased first. */
export async function verifyPreviewLabel(
  label: string,
  secret: string,
  epochOf: (projectId: string) => Promise<number>,
  now = Date.now(),
): Promise<string | null> {
  const normalized = label.toLowerCase();
  if (!LABEL_RE.test(normalized)) {
    return null;
  }
  const id = normalized.slice(0, ID_LENGTH);
  const exp = normalized.slice(ID_LENGTH, ID_LENGTH + EXP_LENGTH);
  const sig = normalized.slice(ID_LENGTH + EXP_LENGTH);
  if (Number(fromBase32(exp)) * 1000 < now) {
    return null;
  }
  const hex = fromBase32(id).toString(16).padStart(32, '0');
  if (hex.length !== 32) {
    return null;
  }
  const projectId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const expected = Buffer.from(sign(secret, id, exp, await epochOf(projectId)));
  return timingSafeEqual(expected, Buffer.from(sig)) ? projectId : null;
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

/** `previewUrlFor` for a project known only by id (a browser job): its epoch read first. */
export async function previewUrlForId(
  config: AppConfigService,
  db: PreviewDb,
  projectId: string,
): Promise<{ url: string; expiresAt: Date }> {
  return previewUrlFor(config, {
    id: projectId,
    previewEpoch: await previewEpochOf(db, projectId),
  });
}

/** V2.2: the address the builder loads for a project (stable within the hour). Same scheme and port as the API. */
export function previewUrlFor(
  config: AppConfigService,
  project: { id: string; previewEpoch: number },
): { url: string; expiresAt: Date } {
  const { label, expiresAt } = previewLabel(
    project.id,
    previewSecret(config),
    Date.now(),
    project.previewEpoch,
  );
  const api = new URL(config.get('core').API_URL);
  return {
    url: `${api.protocol}//${label}${previewHostSuffix(config)}${api.port ? `:${api.port}` : ''}/`,
    expiresAt,
  };
}
