import { z } from 'zod';

const isoDateTime = z.iso.datetime({ offset: true });

/** Mirrors Prisma's `DomainStatus` (BACKEND-PLAN §B12), minus `REMOVED` which never reaches the client. */
export const DomainStatusSchema = z.enum([
  'PENDING_DNS',
  'PARTIAL',
  'CONNECTED',
  'MISCONFIGURED',
  'STALE',
]);
export type DomainStatus = z.infer<typeof DomainStatusSchema>;

export const RegistrarSchema = z.enum([
  'godaddy',
  'namecheap',
  'squarespace',
  'cloudflare',
  'other',
]);
export type Registrar = z.infer<typeof RegistrarSchema>;

export const DnsFindingSchema = z.enum(['found', 'missing', 'wrong']);
export type DnsFinding = z.infer<typeof DnsFindingSchema>;

/** One record's latest resolver answer, for the ⏳/✅/⚠️ rows (F11.4.1). */
export const DomainDiagnosticsRecordSchema = z.object({
  type: z.string(),
  host: z.string(),
  finding: DnsFindingSchema,
  observedValue: z.string().nullable(),
  hint: z.string().nullable(),
});
export type DomainDiagnosticsRecord = z.infer<typeof DomainDiagnosticsRecordSchema>;

export const DomainDiagnosticsSchema = z.object({
  records: z.array(DomainDiagnosticsRecordSchema),
  tlsReady: z.boolean(),
  /** The last check reached the site over our verify path. Absent on connections checked before it was stored. */
  reachable: z.boolean().optional(),
  /** Leftover records to delete (an apex `AAAA` that isn't ours). Advice only: never part of the status. */
  extraRecords: z.array(DomainDiagnosticsRecordSchema).optional(),
});
export type DomainDiagnostics = z.infer<typeof DomainDiagnosticsSchema>;

export const DomainConnectionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  hostname: z.string(),
  apexHostname: z.string(),
  includeApex: z.boolean(),
  redirectApexToWww: z.boolean(),
  status: DomainStatusSchema,
  registrarHint: RegistrarSchema.nullable(),
  checkCount: z.number().int().nonnegative(),
  lastCheckedAt: isoDateTime.nullable(),
  nextCheckAt: isoDateTime.nullable(),
  connectedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type DomainConnection = z.infer<typeof DomainConnectionSchema>;

/** Registrar-specific record labels/values to render in the copy-paste table (F11.3.2). */
export const DomainInstructionRecordSchema = z.object({
  type: z.string(),
  host: z.string(),
  value: z.string(),
  ttl: z.string(),
});
export type DomainInstructionRecord = z.infer<typeof DomainInstructionRecordSchema>;

export const DomainInstructionsSchema = z.object({
  registrar: RegistrarSchema,
  records: z.array(DomainInstructionRecordSchema),
});
export type DomainInstructions = z.infer<typeof DomainInstructionsSchema>;

/** `PUT`/`GET /projects/:projectId/domain` response shape (BACKEND-PLAN B12.3.1/.2). */
export const DomainStateSchema = z.object({
  connection: DomainConnectionSchema,
  instructions: DomainInstructionsSchema,
  diagnostics: DomainDiagnosticsSchema,
});
export type DomainState = z.infer<typeof DomainStateSchema>;

/** EXPERIENCE-PLAN U8.1: the email already running on a domain, which connecting the site keeps working. */
export const DomainEmailCheckSchema = z.object({
  hasEmail: z.boolean(),
  /** "Google Workspace", or null when the mail host isn't one we recognise. */
  provider: z.string().nullable(),
  mailServers: z.array(z.string()),
});
export type DomainEmailCheck = z.infer<typeof DomainEmailCheckSchema>;

export const ConnectDomainRequestSchema = z.object({ domain: z.string().min(1, 'Enter a domain') });
export type ConnectDomainRequest = z.infer<typeof ConnectDomainRequestSchema>;

export interface NormalizedDomain {
  apexHostname: string;
  hostname: string;
}

const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Strips protocol/path/port and a leading `www.`, lowercases, and returns the apex plus canonical `www.`
 * hostname the site is served on — or `null` when the input isn't a plausible domain (B12.7.1's cases:
 * uppercase, pasted URLs, `www.`, IPs). Callers still need to reject `ROOT_DOMAIN` (sub)domains themselves,
 * since this module has no env access.
 */
export function normalizeDomainInput(raw: string): NormalizedDomain | null {
  let value = raw.trim().toLowerCase();
  if (!value) {
    return null;
  }
  value = value.replace(/^https?:\/\//, '').split(/[/?#]/)[0] ?? '';
  value = value.split(':')[0] ?? '';
  value = value.replace(/\.+$/, '');
  if (!value || IPV4_PATTERN.test(value)) {
    return null;
  }
  const apexHostname = value.startsWith('www.') ? value.slice(4) : value;
  if (!apexHostname || apexHostname.startsWith('www.')) {
    return null;
  }
  const labels = apexHostname.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL_PATTERN.test(label))) {
    return null;
  }
  return { apexHostname, hostname: `www.${apexHostname}` };
}

export const DOMAIN_ERROR_CODES = {
  INVALID_DOMAIN: 'INVALID_DOMAIN',
  SUBDOMAIN_NOT_ALLOWED: 'SUBDOMAIN_NOT_ALLOWED',
  DOMAIN_IN_USE: 'DOMAIN_IN_USE',
} as const;
