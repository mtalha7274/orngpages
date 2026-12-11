import { z } from 'zod';

/**
 * SELF-HOSTED-TO-HOSTED OS6.1: a project as one file (`.orngpages`), exported from one install and imported into
 * another (self-hosted ⇄ hosted, or the same install). Defined once for the backend, the dashboard and the tests.
 *
 * The file is a short plain header (the "preamble": counts and sizes, never names or people's data) followed by the
 * payload: a zip, encrypted when it holds people's data (OS6.17). The preamble lets an install refuse a project that
 * won't fit before anything is uploaded (OS6.26); the payload's own `manifest.json` is what the import trusts, and it
 * checks it against what the zip really holds.
 *
 * Inside the zip (§7 of the plan):
 * - `manifest.json`: `PackageManifest`
 * - `project.json`: `PackageProject` (settings, theme, capabilities, secret names, the handoff note)
 * - `code/<path>`: the site's code files, image links as `orngpages-asset:<assetId>/<file>`
 * - `assets.json` + `assets/<assetId>/<file>`: the owner's images, every stored size
 * - `redirects.json`: the site's old addresses
 * - `data/records.jsonl`, `data/users.jsonl`, `data/files.jsonl` + `files/<fileId>`, `data/leads.jsonl`: people's
 *   data (live), only when the exporter included it
 */

/** The package format this core writes. Older ones are read through `upgradePackage`; newer ones are refused. */
export const PACKAGE_FORMAT = 1;
/** The oldest format this core still reads. */
export const PACKAGE_MIN_FORMAT = 1;
export const PACKAGE_EXTENSION = '.orngpages';
/** The file's first bytes. */
export const PACKAGE_MAGIC = 'ORNGPAGES\n';
/** A link to one of the project's own images inside the package (code, settings, records). */
export const PACKAGE_ASSET_SCHEME = 'orngpages-asset:';

/** OS6.14: an upload goes in parts of this size (Cloudflare refuses bodies over 100 MB on Free and Pro). */
export const PACKAGE_PART_BYTES = 50 * 1024 * 1024;

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

/**
 * OS6.23 (S1): what a package may hold. Every limit is checked on what the zip really holds (bytes really inflated),
 * not on what it claims. Generous enough for any project a Business plan holds, small enough that a hostile file can't
 * fill a disk or a database.
 */
export const PACKAGE_LIMITS = {
  /** The whole file. Bigger projects move in pieces (the images stay behind) or with our help. */
  packageBytes: 20 * GB,
  /** Everything once unpacked. */
  unpackedBytes: 24 * GB,
  /** Unpacked size over packed size, per entry: images are stored, text compresses ~10×; a zip bomb is 1000×+. */
  ratio: 200,
  entries: 250_000,
  /** The preamble before the payload. */
  preambleBytes: 64 * 1024,
  /** `manifest.json`, `project.json`, `assets.json`, `redirects.json`. */
  jsonBytes: 8 * MB,
  /** Nesting depth of any JSON value. */
  jsonDepth: 40,
  /** One line of a `.jsonl` file (one record, lead or account). */
  lineBytes: 2 * MB,
  /** `MAX_SITE_FILES` and `MAX_FILE_BYTES` of the code store; managed files are made again on arrival. */
  codeFiles: 200,
  codeFileBytes: 200_000,
  assets: 5_000,
  /** One stored size of one image. */
  assetFileBytes: 25 * MB,
  /** 5× Business's live records (the safety ceiling); the plan's pools refuse less. */
  records: 1_500_000,
  accounts: 100_000,
  visitorFiles: 200_000,
  /** The live app's own upload limit. */
  visitorFileBytes: 1_000_000,
  leads: 500_000,
  redirects: 2_000,
  secrets: 50,
} as const;

const count = z.int().min(0);
const isoDateTime = z.iso.datetime({ offset: true });

/** How the payload is encrypted (OS6.17): AES-256-GCM in chunks, the key from the passphrase with scrypt. */
export const PackageEncryptionSchema = z.object({
  cipher: z.literal('aes-256-gcm'),
  kdf: z.literal('scrypt'),
  /** scrypt's cost (a power of two), block size and parallelism. */
  n: z.int().min(1024).max(1_048_576),
  r: z.int().min(1).max(16),
  p: z.int().min(1).max(4),
  /** Base64. */
  salt: z.string().min(16).max(64),
  /** Base64 HMAC of a fixed text with the key: a wrong passphrase is caught before the upload, not after it. */
  check: z.string().min(16).max(64),
  /** Plain bytes per encrypted chunk. */
  chunkBytes: z
    .int()
    .min(64 * 1024)
    .max(16 * MB),
});
export type PackageEncryption = z.infer<typeof PackageEncryptionSchema>;

export const PackageCountsSchema = z.object({
  codeFiles: count,
  assets: count,
  records: count,
  accounts: count,
  visitorFiles: count,
  leads: count,
  redirects: count,
});
export type PackageCounts = z.infer<typeof PackageCountsSchema>;

export const PackageBytesSchema = z.object({
  /** Every stored size of every image. */
  assets: count,
  /** Visitors' uploads. */
  visitorFiles: count,
});
export type PackageBytes = z.infer<typeof PackageBytesSchema>;

/**
 * The plain header. Untrusted: the import checks every number again against the payload. No names, no people's data:
 * it's readable without the passphrase.
 */
export const PackagePreambleSchema = z.object({
  format: z.int().min(1),
  /** One id per export: a retry of the same file within a day resumes the first import. */
  packageId: z.uuid(),
  createdAt: isoDateTime,
  counts: PackageCountsSchema,
  bytes: PackageBytesSchema,
  /** The payload holds people's data (leads, visitors' accounts and uploads, records). */
  people: z.boolean(),
  encryption: PackageEncryptionSchema.nullable(),
});
export type PackagePreamble = z.infer<typeof PackagePreambleSchema>;

/** `manifest.json`: the preamble's numbers again (inside the encryption), and where the project came from. */
export const PackageManifestSchema = PackagePreambleSchema.omit({ encryption: true }).extend({
  source: z.object({
    edition: z.enum(['self-hosted', 'cloud']),
    /** The newest database migration of the install that wrote it: which core release, for support. */
    release: z.string().max(120).nullable(),
    projectId: z.uuid(),
    /** Where its images were served from (`ASSETS_PUBLIC_BASE_URL`), so links the exporter missed can be found. */
    assetsBaseUrl: z.string().max(500),
  }),
  project: z.object({ name: z.string().max(200), slug: z.string().max(100) }),
  /** What stayed behind, so the import can say so (counts only). */
  leftBehind: z
    .object({
      /** Store orders from before the store was removed (STORE-REMOVAL-PLAN). */
      storeOrders: count.default(0),
      /** Images linked from another project, or that couldn't be read. */
      images: count.default(0),
    })
    .default({ storeOrders: 0, images: 0 }),
});
export type PackageManifest = z.infer<typeof PackageManifestSchema>;

const SecretNameEntry = z.object({
  name: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/),
  group: z.string().max(40).nullable(),
  description: z.string().max(200).nullable(),
});
export type PackageSecretName = z.infer<typeof SecretNameEntry>;

/**
 * `project.json`. Settings are checked with their own schemas on arrival (the theme, site settings, SEO…), so they're
 * loose here: a package from an older core still reads, and a bad value is refused there with its own message.
 */
export const PackageProjectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().max(100),
  businessType: z.string().max(200).nullable(),
  theme: z.record(z.string(), z.unknown()),
  siteSettings: z.record(z.string(), z.unknown()),
  seo: z.record(z.string(), z.unknown()),
  searchSettings: z.record(z.string(), z.unknown()),
  intakeAnswers: z.record(z.string(), z.unknown()),
  capabilities: z.array(z.string().max(40)).max(40),
  codeLockedPaths: z.array(z.string().max(400)).max(200),
  formOrigins: z.array(z.string().max(300)).max(50),
  formEndpointUrl: z.string().max(2000).nullable(),
  closedNotice: z.record(z.string(), z.unknown()).nullable(),
  storeSettings: z.record(z.string(), z.unknown()).nullable(),
  clonedFrom: z
    .object({ url: z.string().max(2000), at: z.string().max(40), rightsConfirmed: z.boolean() })
    .nullable(),
  /** Secret names only, never values: the Secrets page lists them to fill in. */
  secrets: z.array(SecretNameEntry).max(PACKAGE_LIMITS.secrets),
  /** The latest handoff note with the owner's AI (MF0.11): the only part of the log that moves. */
  handoffNote: z.string().max(20_000).nullable(),
  /** The site had been published at least once (it always arrives unpublished). */
  wasPublished: z.boolean(),
});
export type PackageProject = z.infer<typeof PackageProjectSchema>;

const AssetVariantEntry = z.object({
  width: z.int().min(1).max(10_000),
  format: z.enum(['webp', 'jpeg', 'png']),
  /** The file under `assets/<assetId>/`, like `1600.webp`. */
  file: z.string().regex(/^[\w-]{1,60}\.(?:webp|jpg|png)$/),
});

/** One entry of `assets.json`. */
export const PackageAssetSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['UPLOAD', 'LOGO', 'STOCK', 'IMPORTED']),
  width: z.int().min(1).max(20_000).nullable(),
  height: z.int().min(1).max(20_000).nullable(),
  alt: z.string().max(500).nullable(),
  palette: z.array(z.string().max(9)).max(5),
  attribution: z
    .object({
      photographer: z.string().max(200),
      photographerUrl: z.string().max(500),
      pexelsUrl: z.string().max(500),
    })
    .nullable(),
  stockPhotoId: z.string().max(40).nullable(),
  createdAt: isoDateTime,
  variants: z.array(AssetVariantEntry).min(1).max(12),
});
export type PackageAsset = z.infer<typeof PackageAssetSchema>;

export const PackageRedirectSchema = z.object({
  fromPath: z.string().min(1).max(500),
  toPath: z.string().min(1).max(500),
  reason: z.enum(['rename', 'slug', 'owner', 'import']),
});
export type PackageRedirect = z.infer<typeof PackageRedirectSchema>;

/** One line of `data/records.jsonl` (live records; the preview's test data is made again from `app/seed.json`). */
export const PackageRecordSchema = z.object({
  id: z.uuid(),
  collection: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/),
  data: z.record(z.string(), z.unknown()),
  /** The visitor account that made it, or null (the owner, the AI, a sample). */
  createdBy: z.uuid().nullable(),
  position: z.number().finite(),
  stock: z.int().min(0).nullable(),
  sample: z.boolean(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type PackageRecord = z.infer<typeof PackageRecordSchema>;

/** One line of `data/users.jsonl`: a visitor account, without sessions (they sign in again by email link). */
export const PackageUserSchema = z.object({
  id: z.uuid(),
  email: z.email().max(320),
  role: z.string().max(60),
  /** Anything else the account held besides its id, email and role (a name). Never a token or a hash. */
  extra: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])),
});
export type PackageUser = z.infer<typeof PackageUserSchema>;

/** One line of `data/files.jsonl`; its bytes are `files/<id>`. */
export const PackageVisitorFileSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  type: z.enum([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
  ]),
  size: z.int().min(1).max(PACKAGE_LIMITS.visitorFileBytes),
  /** The visitor account that uploaded it. */
  owner: z.uuid(),
  collection: z.string().max(64).nullable(),
  recordId: z.uuid().nullable(),
});
export type PackageVisitorFile = z.infer<typeof PackageVisitorFileSchema>;

const LeadField = z.object({
  label: z.string().max(200),
  value: z.string().max(5_000),
});

/** One line of `data/leads.jsonl`: a lead with every submission and note in its history. */
export const PackageLeadSchema = z.object({
  name: z.string().max(500).nullable(),
  email: z.string().max(320).nullable(),
  phone: z.string().max(60).nullable(),
  message: z.string().max(20_000).nullable(),
  fields: z.array(LeadField).max(100).nullable(),
  formKey: z.string().max(200).nullable(),
  source: z.string().max(200),
  origin: z.string().max(300).nullable(),
  status: z.enum(['NEW', 'CONTACTED', 'BOOKED', 'LOST']),
  notes: z.string().max(50_000),
  submissionCount: z.int().min(1).max(1_000_000),
  lastSubmissionAt: isoDateTime.nullable(),
  repliedAt: isoDateTime.nullable(),
  spamAt: isoDateTime.nullable(),
  reviewRequestedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  activities: z
    .array(
      z.object({
        type: z.enum(['SUBMISSION', 'CREATED', 'UPDATED', 'STATUS_CHANGED', 'NOTE_ADDED']),
        actor: z.string().max(40),
        data: z.unknown(),
        createdAt: isoDateTime,
      }),
    )
    .max(1_000),
});
export type PackageLead = z.infer<typeof PackageLeadSchema>;

/** Where a package job is. */
export const PACKAGE_JOB_STATUSES = [
  /** Import: parts still coming in. */
  'uploading',
  'queued',
  'working',
  /** Export: ready to download. Import: the project is in the account. */
  'done',
  'failed',
  'cancelled',
  /** Export: the file was removed after a day. */
  'expired',
] as const;
export type PackageJobStatus = (typeof PACKAGE_JOB_STATUSES)[number];

export interface PackageJobDto {
  id: string;
  direction: 'export' | 'import';
  status: PackageJobStatus;
  /** Export: the project exported. Import: the project made (once done). */
  projectId: string | null;
  projectName: string | null;
  fileName: string;
  /** The file's size, once known. */
  bytes: number | null;
  encrypted: boolean;
  people: boolean;
  /** Import: parts received so far (an upload resumes from the missing ones). */
  receivedParts: number[];
  partBytes: number;
  /** What it's doing, for a progress line. */
  step: string | null;
  done: number | null;
  total: number | null;
  /** Why it failed, in the owner's words. */
  error: string | null;
  /** Things the owner should know: images left behind, secrets to fill in, values that didn't fit. */
  notes: string[];
  createdAt: string;
  expiresAt: string;
}

/** `POST /projects/:projectId/package`: export a project. */
export const ExportPackageRequestSchema = z.object({
  /** Leads, visitors' accounts and uploads, records. With them, the file is encrypted (OS6.17). */
  includePeople: z.boolean(),
  /** Exports with people's data confirm with the password, or a Google sign-in from the last 10 minutes. */
  password: z.string().min(1).max(200).optional(),
});
export type ExportPackageRequest = z.infer<typeof ExportPackageRequestSchema>;

export interface ExportPackageResponse {
  job: PackageJobDto;
  /** Shown once: nobody, us included, can open the file without it. Null when the file isn't encrypted. */
  passphrase: string | null;
}

/** `POST /project-imports`: start an import with the file's preamble; nothing is uploaded until it fits. */
export const StartImportRequestSchema = z.object({
  preamble: PackagePreambleSchema,
  fileName: z.string().min(1).max(200),
  /** The whole file's size. */
  bytes: z.int().min(1).max(PACKAGE_LIMITS.packageBytes),
});
export type StartImportRequest = z.infer<typeof StartImportRequestSchema>;

/** `POST /project-imports/:id/complete`: every part is in; check the passphrase and start. */
export const CompleteImportRequestSchema = z.object({
  passphrase: z.string().trim().min(1).max(200).optional(),
});
export type CompleteImportRequest = z.infer<typeof CompleteImportRequestSchema>;

export type ReadPreambleResult =
  | { ok: true; preamble: PackagePreamble; payloadOffset: number }
  | { ok: false; reason: 'not-a-package' | 'too-short' | 'unreadable' | 'newer' | 'older' };

/** In browsers and Node alike; the shared package carries neither's types. */
declare const TextDecoder: new (
  label: string,
  options?: { fatal?: boolean },
) => { decode(input: Uint8Array): string };

/**
 * The preamble from a file's first bytes (`PACKAGE_LIMITS.preambleBytes` + 14 are always enough): the magic, a 4-byte
 * big-endian length, then that much JSON. Works in the browser (before the upload) and on the server.
 */
export function readPackagePreamble(head: Uint8Array): ReadPreambleResult {
  // The magic is ASCII: one byte a character.
  const magic = Array.from(PACKAGE_MAGIC, (char) => char.charCodeAt(0));
  if (head.length < magic.length + 4) {
    return { ok: false, reason: head.length === 0 ? 'not-a-package' : 'too-short' };
  }
  if (!magic.every((byte, index) => head[index] === byte)) {
    return { ok: false, reason: 'not-a-package' };
  }
  const at = magic.length;
  const length =
    ((head[at]! << 24) >>> 0) + (head[at + 1]! << 16) + (head[at + 2]! << 8) + head[at + 3]!;
  if (length < 2 || length > PACKAGE_LIMITS.preambleBytes) {
    return { ok: false, reason: 'unreadable' };
  }
  if (head.length < at + 4 + length) {
    return { ok: false, reason: 'too-short' };
  }
  let json: unknown;
  try {
    json = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(at + 4, at + 4 + length)),
    );
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  const format = (json as { format?: unknown } | null)?.format;
  if (typeof format === 'number' && format > PACKAGE_FORMAT) {
    return { ok: false, reason: 'newer' };
  }
  if (typeof format === 'number' && format < PACKAGE_MIN_FORMAT) {
    return { ok: false, reason: 'older' };
  }
  const parsed = PackagePreambleSchema.safeParse(json);
  return parsed.success
    ? { ok: true, preamble: parsed.data, payloadOffset: at + 4 + length }
    : { ok: false, reason: 'unreadable' };
}

/** What the owner reads when a file can't be imported, by `readPackagePreamble`'s reason. */
export const PREAMBLE_PROBLEMS: Record<
  Exclude<ReadPreambleResult, { ok: true }>['reason'],
  string
> = {
  'not-a-package': `That isn't a project file. Choose a ${PACKAGE_EXTENSION} file made with "Export project".`,
  'too-short': 'That file is cut short. Download it again and try once more.',
  unreadable: "That project file can't be read. Export it again and try once more.",
  newer:
    'That project file comes from a newer version. Update this install first, then import it again.',
  older:
    'That project file is from a version this install no longer reads. Export it again from an updated install.',
};

/** The parts a file of `bytes` is cut into. */
export function packagePartCount(bytes: number, partBytes = PACKAGE_PART_BYTES): number {
  return Math.max(1, Math.ceil(bytes / partBytes));
}
