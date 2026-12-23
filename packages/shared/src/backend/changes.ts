import { z } from 'zod';
import { SecretNameSchema } from '../app/api';

/**
 * EXTERNAL-BACKEND-PLAN EB4: changes to an owner's Supabase as the Supabase page shows them, the owner's yes or no, and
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
  /** The owner answered a question about it; otherwise it ran by itself (EB6.11). */
  asked: z.boolean(),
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

// ---------------------------------------------------------------------------------------------------------------
// What only the owner can do
// ---------------------------------------------------------------------------------------------------------------

/** One thing on the owner's list, as their AI writes it. The same `key` again rewrites it. */
export const NewBackendStepSchema = z
  .object({
    key: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,47}$/)
      .describe('A name for the step, like twilio-key. The same one again rewrites the step.'),
    title: z.string().trim().min(3).max(120),
    steps: z.array(z.string().trim().min(1).max(400)).max(12).describe('Where to click, in order.'),
    values: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(60),
          value: z.string().trim().min(1).max(500),
        }),
      )
      .max(8)
      .optional()
      .describe('Exact values the owner copies there, like a webhook address.'),
    url: z
      .url({ protocol: /^https$/ })
      .max(500)
      .optional()
      .describe('The page it is done on.'),
    secretName: SecretNameSchema.optional().describe(
      'When the step is to save a key: the name to save it under. Done once it is there.',
    ),
  })
  .strict();
export type NewBackendStep = z.infer<typeof NewBackendStepSchema>;

export const BackendStepSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  title: z.string(),
  steps: z.array(z.string()),
  values: z.array(z.object({ label: z.string(), value: z.string() })),
  url: z.string().nullable(),
  secretName: z.string().nullable(),
  clientName: z.string().nullable(),
  doneAt: z.string().nullable(),
});
export type BackendStep = z.infer<typeof BackendStepSchema>;

// ---------------------------------------------------------------------------------------------------------------
// How visitors sign in
// ---------------------------------------------------------------------------------------------------------------

export const SIGN_IN_METHODS = ['email-link', 'email-code', 'password', 'google'] as const;
export const SignInMethodSchema = z.enum(SIGN_IN_METHODS);
export type SignInMethod = z.infer<typeof SignInMethodSchema>;

// ---------------------------------------------------------------------------------------------------------------
// What's in it
// ---------------------------------------------------------------------------------------------------------------

/** Who may call a function. `schedule`: our own timer, by a key only the timer and the function know. */
export const FUNCTION_ACCESSES = ['signed-in', 'public', 'webhook', 'schedule'] as const;
export const FunctionAccessSchema = z.enum(FUNCTION_ACCESSES);
export type FunctionAccess = z.infer<typeof FunctionAccessSchema>;

export const BackendFunctionSchema = z.object({
  name: z.string(),
  /** Null for one that wasn't deployed from here. */
  access: FunctionAccessSchema.nullable(),
  /** Five cron fields, UTC. */
  schedule: z.string().nullable(),
  /** `changed`: the files differ from what's live. `no-file`: live, without a file in the project. */
  state: z.enum(['live', 'changed', 'not-deployed', 'no-file']),
  deployedAt: z.string().nullable(),
});
export type BackendFunction = z.infer<typeof BackendFunctionSchema>;

/** `GET /projects/:projectId/backend/overview`. */
/**
 * EB6.3: who sends the emails visitors sign in with: us, the owner's own setup, or Supabase's built-in ones, which
 * reach only the members of the owner's Supabase organization.
 */
export const SignInEmailsSchema = z.enum(['us', 'own', 'supabase']);
export type SignInEmails = z.infer<typeof SignInEmailsSchema>;

/** For the owner and their AI alike. */
export const SIGN_IN_EMAILS_WORDS: Record<SignInEmails, string> = {
  us: 'Sent for you, in your app’s name',
  own: 'Sent by the email setup you have on Supabase',
  supabase: 'Sent by Supabase, only to members of your Supabase organization',
};

export const BackendOverviewDtoSchema = z.object({
  /** Read from Supabase just now; null when it isn't up or didn't answer. */
  now: z
    .object({
      access: z.array(TableAccessSchema),
      problems: z.array(z.string()),
      functions: z.array(BackendFunctionSchema),
      signIn: z.object({
        email: z.boolean(),
        google: z.boolean(),
        newAccounts: z.enum(['open', 'closed']),
        methods: z.array(SignInMethodSchema).nullable(),
        emails: SignInEmailsSchema,
      }),
      accounts: z.number().nullable(),
    })
    .nullable(),
  steps: z.array(BackendStepSchema),
});
export type BackendOverviewDto = z.infer<typeof BackendOverviewDtoSchema>;

/** `POST /projects/:projectId/backend/steps/:stepId`: the owner ticks one off, or takes the tick back. */
export const SetBackendStepSchema = z.object({ done: z.boolean() }).strict();
export type SetBackendStep = z.infer<typeof SetBackendStepSchema>;
