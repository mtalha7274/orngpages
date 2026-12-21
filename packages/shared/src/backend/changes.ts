import { z } from 'zod';

/**
 * EXTERNAL-BACKEND-PLAN EB4: changes to an owner's Supabase as the Backend page shows them, the owner's yes or no, and
 * "who can see what" in words.
 */

export const BACKEND_CHANGE_KINDS = ['migration', 'function', 'sign_in'] as const;
export const BackendChangeKindSchema = z.enum(BACKEND_CHANGE_KINDS);
export type BackendChangeKind = z.infer<typeof BackendChangeKindSchema>;

/**
 * `waiting`: for the owner's yes. `running`: sent, no answer yet. `expired`: nobody answered in time, or the database
 * changed since the question.
 */
export const BACKEND_CHANGE_STATUSES = [
  'waiting',
  'running',
  'applied',
  'failed',
  'declined',
  'expired',
] as const;
export const BackendChangeStatusSchema = z.enum(BACKEND_CHANGE_STATUSES);
export type BackendChangeStatus = z.infer<typeof BackendChangeStatusSchema>;

/** A yes that isn't given by then stops counting. */
export const APPROVAL_HOURS = 24;

export const BackendChangeSchema = z.object({
  id: z.uuid(),
  kind: BackendChangeKindSchema,
  /** `add_bookings`, or the function's name. */
  name: z.string(),
  /** What it does, in the words of the AI that asked. */
  summary: z.string(),
  status: BackendChangeStatusSchema,
  /** Why it needs the owner's yes, one plain sentence each. */
  risks: z.array(z.string()),
  /** What a yes runs, to the letter. */
  sha256: z.string(),
  sql: z.string().nullable(),
  /** A waiting function's code, for the owner who wants to look. */
  code: z.array(z.object({ path: z.string(), content: z.string() })).nullable(),
  clientName: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  appliedAt: z.string().nullable(),
  error: z.string().nullable(),
});
export type BackendChange = z.infer<typeof BackendChangeSchema>;

/** `GET /projects/:projectId/backend/changes`: the waiting ones first, then the newest. */
export const BackendChangesSchema = z.object({ changes: z.array(BackendChangeSchema) });
export type BackendChanges = z.infer<typeof BackendChangesSchema>;

/** `POST /projects/:projectId/backend/changes/:changeId/answer`: for exactly what was shown. */
export const AnswerBackendChangeSchema = z
  .object({ approve: z.boolean(), sha256: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();
export type AnswerBackendChange = z.infer<typeof AnswerBackendChangeSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Who can see what
// ---------------------------------------------------------------------------------------------------------------

/**
 * Who a table's rules let in. `some-anyone`: strangers, for some rows (the published ones). `own`: a visitor, for the
 * rows that are theirs. `some`: some signed-in visitors, by a rule of the app (staff, a team).
 */
export const AUDIENCES = ['anyone', 'signed-in', 'some-anyone', 'some', 'own', 'nobody'] as const;
export const AudienceSchema = z.enum(AUDIENCES);
export type Audience = z.infer<typeof AudienceSchema>;

export const TableAccessSchema = z.object({
  table: z.string(),
  read: AudienceSchema,
  add: AudienceSchema,
  change: AudienceSchema,
  remove: AudienceSchema,
});
export type TableAccess = z.infer<typeof TableAccessSchema>;

export const AUDIENCE_WORDS: Record<Audience, string> = {
  anyone: 'Anyone',
  'signed-in': 'Every signed-in visitor',
  'some-anyone': 'Anyone, some rows only',
  some: 'Some signed-in visitors',
  own: 'Only the person it belongs to',
  nobody: 'Nobody, only your functions',
};
