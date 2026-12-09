import { z } from 'zod';

/**
 * AI-KEYS-PLAN AK3.1: `app/ai.json`, the AI tasks an owner's app may run. The instructions stay on our server; a visitor
 * only fills in the inputs the task declares (AK0.2), so a site can't become a free general chatbot on the owner's
 * credits. Read by the code store, the build gate, the site door (`/_api/v1/ai/:task`) and the agent's reference.
 */
export const APP_AI_PATH = 'app/ai.json';

/** Names like actions': `describePhoto`. */
export const AI_TASK_NAME = /^[a-z][a-zA-Z0-9_]{0,39}$/;
export const AI_FIELD_TYPES = ['string', 'number', 'boolean', 'string[]'] as const;
export type AiFieldType = (typeof AI_FIELD_TYPES)[number];

/** Hard limits of the file itself; the env's `AI_APP_*` limits apply on top at run time. */
export const AI_TASK_LIMITS = {
  tasks: 20,
  instructionsChars: 4_000,
  textChars: 20_000,
  outputTokens: 4_000,
  fields: 20,
  historyTurns: 20,
  perVisitorPerDay: 10_000,
  /** One photo, as a `data:` URL (the kit shrinks it to 1024 px first). */
  imageBytes: 1_500_000,
} as const;

export const AI_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

export const AiTaskAccessSchema = z.union([
  z.enum(['everyone', 'signed-in']),
  z.object({ roles: z.array(z.string().min(1).max(40)).min(1).max(20) }).strict(),
]);
export type AiTaskAccess = z.infer<typeof AiTaskAccessSchema>;

export const AiTaskOutputSchema = z.union([
  z.literal('text'),
  z
    .object({
      fields: z
        .record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), z.enum(AI_FIELD_TYPES))
        .refine((fields) => Object.keys(fields).length > 0, 'List at least one field')
        .refine(
          (fields) => Object.keys(fields).length <= AI_TASK_LIMITS.fields,
          `At most ${AI_TASK_LIMITS.fields} fields`,
        ),
    })
    .strict(),
]);
export type AiTaskOutput = z.infer<typeof AiTaskOutputSchema>;

export const AiTaskSchema = z
  .object({
    /** What the AI does, in the owner's voice. Fixed: visitors never change it. */
    instructions: z.string().trim().min(1).max(AI_TASK_LIMITS.instructionsChars),
    input: z
      .object({
        text: z
          .object({ maxChars: z.number().int().min(1).max(AI_TASK_LIMITS.textChars) })
          .strict()
          .optional(),
        image: z.boolean().optional(),
        /** The conversation so far, for chat-like tasks. */
        history: z.boolean().optional(),
      })
      .strict()
      .default({}),
    output: AiTaskOutputSchema.default('text'),
    access: AiTaskAccessSchema.default('everyone'),
    perVisitorPerDay: z.number().int().min(1).max(AI_TASK_LIMITS.perVisitorPerDay).optional(),
    maxOutputTokens: z.number().int().min(16).max(AI_TASK_LIMITS.outputTokens).optional(),
  })
  .strict()
  .refine(
    (task) => task.input.text || task.input.image || task.input.history,
    'A task takes at least one input: text, image or history',
  );
export type AiTask = z.infer<typeof AiTaskSchema>;

export const AppAiSchema = z
  .object({
    version: z.literal(1),
    tasks: z
      .record(z.string().regex(AI_TASK_NAME), AiTaskSchema)
      .refine(
        (tasks) => Object.keys(tasks).length <= AI_TASK_LIMITS.tasks,
        `At most ${AI_TASK_LIMITS.tasks} tasks`,
      ),
  })
  .strict();
export type AppAi = z.infer<typeof AppAiSchema>;

export const AiHistoryTurnSchema = z
  .object({ role: z.enum(['user', 'assistant']), text: z.string().max(AI_TASK_LIMITS.textChars) })
  .strict();
export type AiHistoryTurn = z.infer<typeof AiHistoryTurnSchema>;

/** `POST /_api/v1/ai/:task`: what the kit's `useAI(task).run(...)` sends. */
export const AiTaskRequestSchema = z
  .object({
    text: z.string().max(AI_TASK_LIMITS.textChars).optional(),
    /** A `data:` URL (jpeg, png, webp or gif). */
    image: z
      .string()
      .max(Math.ceil((AI_TASK_LIMITS.imageBytes * 4) / 3) + 64)
      .optional(),
    history: z.array(AiHistoryTurnSchema).max(AI_TASK_LIMITS.historyTurns).optional(),
  })
  .strict();
export type AiTaskRequest = z.infer<typeof AiTaskRequestSchema>;

/** Whether a `data:` URL is one photo of a type the model reads, and its decoded size. */
export function parseImageDataUrl(url: string): { type: string; bytes: number } | null {
  const match = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
  if (!match || !(AI_IMAGE_TYPES as readonly string[]).includes(match[1]!)) return null;
  const base64 = match[2]!;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return { type: match[1]!, bytes: Math.floor((base64.length * 3) / 4) - padding };
}

/** The `useAI('name')` calls in site code, for the build gate's check that each task exists (AK3.8). */
export function aiTaskCalls(code: string): string[] {
  return [...code.matchAll(/\buseAI\s*(?:<[^>]*>)?\s*\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]!);
}

/** AK2.2: secret AI keys. The site key has no secret at all. */
export const AI_KEY_PATTERN = /^opk_(live|test)_[A-Za-z0-9]{32}$/;
/** AK3.8: anything that looks like one, in site files. */
export const AI_KEY_IN_CODE = /\bopk_(?:live|test)_[A-Za-z0-9]{8,}/;

// --- The owner's API (`/projects/:id/ai`) ---

export const AiKeyDtoSchema = z.object({
  id: z.string(),
  kind: z.enum(['site', 'secret']),
  name: z.string(),
  /** Secret keys: `opk_live_AbCd`. */
  prefix: z.string().nullable(),
  /** Credits (fractional), this month. */
  monthlyCapCredits: z.number().nullable(),
  spentCredits: z.number(),
  calls: z.number().int(),
  paused: z.boolean(),
  revoked: z.boolean(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.enum(['owner', 'agent']),
});
export type AiKeyDto = z.infer<typeof AiKeyDtoSchema>;

export const AiTaskSummarySchema = z.object({
  name: z.string(),
  access: AiTaskAccessSchema,
  inputs: z.array(z.enum(['text', 'image', 'history'])),
  output: z.enum(['text', 'fields']),
  /** This month. */
  calls: z.number().int(),
});
export type AiTaskSummary = z.infer<typeof AiTaskSummarySchema>;

export const ProjectAiStateSchema = z.object({
  on: z.boolean(),
  /** The server offers AI (AK6.4). */
  available: z.boolean(),
  month: z.object({ credits: z.number(), calls: z.number().int() }),
  tasks: z.array(AiTaskSummarySchema),
  /** Set when the saved `app/ai.json` doesn't pass the rules. */
  tasksError: z.string().nullable(),
  keys: z.array(AiKeyDtoSchema),
  /** The OpenAI-compatible base URL for secret keys. */
  baseUrl: z.string(),
  keysLimit: z.number().int(),
});
export type ProjectAiState = z.infer<typeof ProjectAiStateSchema>;

export const CreateAiKeySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    monthlyCapCredits: z.number().positive().max(1_000_000).nullable().optional(),
  })
  .strict();
export type CreateAiKey = z.infer<typeof CreateAiKeySchema>;

export const UpdateAiKeySchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    monthlyCapCredits: z.number().positive().max(1_000_000).nullable().optional(),
    paused: z.boolean().optional(),
  })
  .strict();
export type UpdateAiKey = z.infer<typeof UpdateAiKeySchema>;

/** The one time a secret key is shown. */
export const CreatedAiKeySchema = z.object({ key: AiKeyDtoSchema, secret: z.string() });
export type CreatedAiKey = z.infer<typeof CreatedAiKeySchema>;

/** AK8.4: the chat's card for a key the owner asked the agent for. */
export const CreateAiKeyInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60).describe('What the key is for, e.g. "Zapier"'),
    monthlyCapCredits: z
      .number()
      .positive()
      .max(100_000)
      .optional()
      .describe('A monthly spending cap in credits, only if the owner asked for one'),
  })
  .strict();
export type CreateAiKeyInput = z.infer<typeof CreateAiKeyInputSchema>;

export const AiKeyCardDataSchema = z.object({
  formId: z.string(),
  name: z.string(),
  monthlyCapCredits: z.number().nullable(),
  /** Set once the owner made it: the key's shown prefix (never the key). */
  created: z.object({ id: z.string(), prefix: z.string() }).nullable(),
});
export type AiKeyCardData = z.infer<typeof AiKeyCardDataSchema>;
