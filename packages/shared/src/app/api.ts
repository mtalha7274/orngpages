import { z } from 'zod';

/** DYNAMIC-SITES-PLAN DY2.5: the owner routes for a site's records (`/projects/:projectId/app/…`). */

export const MAX_RECORDS_PER_REQUEST = 100;

/** A record as the owner sees it: every field (hidden ones too), plus position and timestamps. */
export type OwnerRecord = {
  id: string;
  position: number;
  createdAt: string;
  updatedAt: string;
  /** BUILD-DEPTH-PLAN BD2.1: added by the AI as a sample; the owner's first edit makes it real. */
  sample: boolean;
} & Record<string, unknown>;

export interface AppCollectionSummary {
  name: string;
  /** `content` is the owner's (one set, shown in the preview too); `user-data` is what visitors make, per environment. */
  kind: 'content' | 'user-data' | 'system';
  label: string;
  titleField: string | null;
  /** Field definitions from app/schema.json, in order. */
  fields: Record<
    string,
    {
      type: string;
      label?: string;
      help?: string;
      required?: boolean;
      hidden?: boolean;
      options?: string[];
      to?: string;
      max?: number;
      many?: boolean;
      /** Not changed here: `always` is shown on a saved row only; `after-create` is set when adding, then fixed. */
      readOnly?: 'always' | 'after-create';
      /** Asked only when adding a row (an order's product and quantity). */
      createOnly?: boolean;
    }
  >;
  /** `/shop/:slug` when each record has a page. */
  pagePath: string | null;
  count: number;
  /** BD2.3: how many of them are samples. */
  samples: number;
  /** False when rows can't be removed here (an order is cancelled instead). */
  removable?: boolean;
}

export interface AppOverview {
  hasApp: boolean;
  collections: AppCollectionSummary[];
  /** "Anyone can see: Products…" */
  accessReport: string | null;
  currency: string | null;
  /** DY2.4: the live pages couldn't be refreshed after the last changes (retrying didn't help). */
  refreshFailedAt: string | null;
}

export const RecordsQuerySchema = z.object({
  search: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  /** Product table filters are applied before counting and paginating. */
  filter: z.enum(['hidden', 'out']).optional(),
  /** CAPABILITIES-PLAN CB6: the preview's own data (what the owner and testers made there), read-only. */
  env: z.enum(['live', 'preview']).optional(),
});
export type RecordsQuery = z.infer<typeof RecordsQuerySchema>;

export interface RecordsPage {
  records: OwnerRecord[];
  total: number;
}

/** OFFER-PLAN OF4: how much of one allowance is used. */
export interface AppUsageMeter {
  used: number;
  /** Null for no limit: a single-owner install (OPEN-SOURCE-PLAN OS1.4). */
  limit: number | null;
}

/** OFFER-PLAN OF4: what one data env of a project's app holds against its allowance (the meters in Cloud). */
export interface AppUsage {
  env: 'live' | 'preview';
  records: AppUsageMeter;
  accounts: AppUsageMeter;
  /** Bytes. Live: the whole account's live files (OFFER-PLAN OF3.6). */
  storage: AppUsageMeter;
  /** OFFER-PLAN OF3.3: live only (null in the preview, which sends none): the account's app emails this calendar
   * month (UTC) against its allowance, and `debt`, micros owed for emails sent with no credits left (OF5.7). */
  emails: (AppUsageMeter & { debt: number }) | null;
}

/** CAPABILITIES-PLAN CB10: a file a visitor uploaded to the project's app (Cloud → Files). */
export interface AppFile {
  id: string;
  name: string;
  type: string;
  /** Bytes; null for files uploaded before sizes were kept. */
  size: number | null;
  /** The record it's attached to, when the upload named one. */
  collection: string | null;
  recordId: string | null;
  /** The visitor's email, when their account still exists. */
  uploadedBy: string | null;
  createdAt: string;
}

const values = z.record(z.string(), z.unknown());

export const CreateRecordsRequestSchema = z.object({
  records: z.array(values).min(1).max(MAX_RECORDS_PER_REQUEST),
});
export type CreateRecordsRequest = z.infer<typeof CreateRecordsRequestSchema>;

export const UpdateRecordsRequestSchema = z.object({
  changes: z
    .array(z.object({ id: z.uuid(), values }))
    .min(1)
    .max(MAX_RECORDS_PER_REQUEST),
});
export type UpdateRecordsRequest = z.infer<typeof UpdateRecordsRequestSchema>;

export const DeleteRecordsRequestSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(MAX_RECORDS_PER_REQUEST),
});
export type DeleteRecordsRequest = z.infer<typeof DeleteRecordsRequestSchema>;

export interface WriteRecordsResponse {
  records: OwnerRecord[];
  /** Undo with `POST …/app/changes/:changeSetId/revert`. */
  changeSetId: string;
}

export interface AppChangeSet {
  changeSetId: string;
  summary: string;
  createdAt: string;
  source: string;
}

/** A 422's `details.problems`: which record (by index in the request) and field. */
export interface RecordProblemDetail {
  index?: number;
  field: string;
  message: string;
}

/** APP-INTENT-PLAN (Cloud → Secrets): a stored secret as the owner sees it: its name and hint, never the value. */
export interface ProjectSecret {
  name: string;
  label: string;
  group: string;
  description: string | null;
  /** `rk_live_••••4f2a`. */
  hint: string;
  updatedAt: string;
  /** Set by a connection (Stripe), changed only there. */
  managed: boolean;
}

/** Secrets our own connections keep (Settings → Store → Card payments), shown in the Stripe group. */
export const PROJECT_SECRET_LABELS: Record<string, string> = {
  stripe_key: 'Stripe key',
  stripe_webhook_secret: 'Stripe webhook signing secret',
  stripe_refresh_token: 'Stripe connection',
  stripe_access_token: 'Stripe connection (short-lived)',
};
export const MANAGED_SECRET_GROUP = 'Stripe';

/** An owner's own secret: `MAILCHIMP_API_KEY`. Uppercase, so it can never be one of the managed names. */
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
export const MAX_PROJECT_SECRETS = 50;
export const DEFAULT_SECRET_GROUP = 'Other';

export const SecretNameSchema = z
  .string()
  .regex(SECRET_NAME_RE, 'Use capitals, digits and _, like MAILCHIMP_API_KEY');

const secretGroup = z.string().trim().min(1).max(40);
const secretDescription = z.string().trim().max(200);

/** `PUT /projects/:id/app/secrets/:name`: add one, or change its value, group or description. */
export const SaveSecretRequestSchema = z.object({
  /** Required for a new secret; left out to keep the stored value. */
  value: z.string().min(1).max(8000).optional(),
  group: secretGroup.optional(),
  description: secretDescription.nullable().optional(),
  /** EXTERNAL-BACKEND-PLAN EB4.5: yes, replace the key another of the owner's projects uses on the same Supabase. */
  replaceShared: z.boolean().optional(),
  /** A chat card that asked for it (APP-INTENT-PLAN AD16), marked saved. */
  sessionId: z.string().min(1).max(64).optional(),
  formId: z.string().min(1).max(100).optional(),
});
export type SaveSecretRequest = z.infer<typeof SaveSecretRequestSchema>;

/** The error `code` when saving would replace a key another project uses on the same Supabase project. */
export const SECRET_SHARED_ERROR = 'SECRET_SHARED';

export interface SaveSecretResult {
  hint: string | null;
  /** The owner's Supabase has it (`sent`) or gets it with the next deploy (`later`); null: no Supabase here. */
  backend: 'sent' | 'later' | null;
}

/** The chat card from `request_secret`: a secure field whose value goes to encrypted storage, never to the AI. */
export const SecretRequestDataSchema = z.object({
  formId: z.string().min(1),
  name: SecretNameSchema,
  group: secretGroup,
  /** What it's for and where to find it, in the AI's words. */
  description: secretDescription,
  answer: z.enum(['saved', 'skipped']).nullable().default(null),
});
export type SecretRequestData = z.infer<typeof SecretRequestDataSchema>;

/** The AI's request (`request_secret`): a name, a group and why. Never a value. */
export const RequestSecretInputSchema = z.object({
  name: SecretNameSchema.describe('Like MAILCHIMP_API_KEY: capitals, digits and _.'),
  group: secretGroup.describe('The service it belongs to, e.g. "Mailchimp".'),
  description: secretDescription
    .min(1)
    .describe(
      "What it's for and where the owner finds it, in one or two sentences, in the owner's language.",
    ),
});
export type RequestSecretInput = z.infer<typeof RequestSecretInputSchema>;
