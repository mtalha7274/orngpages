import { z } from 'zod';
import type { APP_CAPABILITIES } from './requirements';

export const AppAuthSchema = z
  .object({
    version: z.literal(1),
    signup: z.enum(['open', 'closed']).default('open'),
    roles: z
      .array(z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/))
      .max(20)
      .default(['member']),
    defaultRole: z.string().default('member'),
    /** The owner's choice (Cloud → Users → Sign-in): the preview signs test accounts in at once, or emails the same
     * sign-in link as the live app, to test the real flow. Live apps always email it: opening it confirms the email. */
    previewSignIn: z.enum(['instant', 'email']).default('instant'),
  })
  .strict()
  .refine(
    (v) => v.roles.includes(v.defaultRole) && !v.roles.includes('owner'),
    'Default role must be declared; owner is reserved',
  );
export type AppAuth = z.infer<typeof AppAuthSchema>;

/** Expressions and actions are interpreted by the platform, never evaluated as JavaScript. */
export type AppExpression =
  null | string | number | boolean | AppExpression[] | { [key: string]: AppExpression };
export const AppExpressionSchema: z.ZodType<AppExpression> = z.lazy(() =>
  z.union([
    z.null(),
    z.string().max(20_000),
    z.number().finite(),
    z.boolean(),
    z.array(AppExpressionSchema).max(100),
    z.record(z.string().max(80), AppExpressionSchema),
  ]),
);
export const ActionStepSchema = z
  .object({
    op: z.enum(['query', 'assert', 'set', 'create', 'update', 'delete', 'if', 'each']),
    as: z
      .string()
      .regex(/^[a-z][a-zA-Z0-9_]{0,39}$/)
      .optional(),
    collection: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,39}$/)
      .optional(),
    value: AppExpressionSchema.optional(),
    where: z.record(z.string(), AppExpressionSchema).optional(),
    id: AppExpressionSchema.optional(),
    message: z.string().max(200).optional(),
    /** Nested step names refer to the same action's steps, preventing recursive definitions. */
    // oxlint-disable-next-line unicorn/no-thenable -- Declarative branch data is not a Promise callback.
    then: z.array(z.string()).max(30).optional(),
    otherwise: z.array(z.string()).max(30).optional(),
  })
  .strict();
/** Every `$op` an action expression may use: the evaluator (backend apps/runtime/expression.ts), the schema check
 * below and the agent's reference all read this list, so a model can't save an operation that fails at runtime
 * (`lte` once saved fine and made every chat message a 500, Meet Nearby 2026-10-16). */
export const EXPRESSION_OPS = [
  'eq',
  'ne',
  'and',
  'or',
  'not',
  'add',
  'subtract',
  'multiply',
  'gt',
  'gte',
  'lt',
  'lte',
  'length',
  'concat',
  'coalesce',
  'sort',
  'contains',
] as const;

/** The `$op` names in an expression that aren't in EXPRESSION_OPS. */
export function unknownExpressionOps(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) unknownExpressionOps(item, found);
  } else if (value && typeof value === 'object') {
    const op = (value as { $op?: unknown }).$op;
    if (typeof op === 'string' && !(EXPRESSION_OPS as readonly string[]).includes(op))
      found.add(op);
    for (const item of Object.values(value)) unknownExpressionOps(item, found);
  }
  return found;
}

export const AppActionSchema = z
  .object({
    input: z.record(
      z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/),
      z.enum(['string', 'number', 'boolean', 'id']),
    ),
    roles: z.array(z.string().max(40)).max(20).default(['member']),
    steps: z.record(z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/), ActionStepSchema),
    run: z.array(z.string()).min(1).max(30),
    result: AppExpressionSchema.optional(),
  })
  .strict()
  .superRefine((a, ctx) => {
    const visitedDepth = new Map<string, number>();
    const visit = (names: string[], stack: string[], depth: number) => {
      if (depth > 8) {
        ctx.addIssue({ code: 'custom', message: 'Actions may nest at most 8 levels' });
        return;
      }
      for (const name of names) {
        const s = a.steps[name];
        if (!s || stack.includes(name)) {
          ctx.addIssue({ code: 'custom', message: `Missing or recursive step: ${name}` });
          continue;
        }
        // Reused branches must not cause exponential work during configuration validation.
        if ((visitedDepth.get(name) ?? -1) >= depth) continue;
        visitedDepth.set(name, depth);
        if (['query', 'create', 'update', 'delete'].includes(s.op) && !s.collection)
          ctx.addIssue({ code: 'custom', message: `${name} needs a collection` });
        if (['update', 'delete'].includes(s.op) && s.id === undefined)
          ctx.addIssue({ code: 'custom', message: `${name} needs an id` });
        visit([...(s.then ?? []), ...(s.otherwise ?? [])], [...stack, name], depth + 1);
      }
    };
    visit(a.run, [], 0);
    const unknown = unknownExpressionOps([a.steps, a.result]);
    if (unknown.size > 0)
      ctx.addIssue({
        code: 'custom',
        message: `Unknown expression operation ${[...unknown].map((op) => `"${op}"`).join(', ')}: use one of ${EXPRESSION_OPS.join(', ')}`,
      });
  });
export const AppActionsSchema = z
  .object({
    version: z.literal(1),
    actions: z.record(z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/), AppActionSchema),
  })
  .strict();
export type AppActions = z.infer<typeof AppActionsSchema>;
export type AppAction = z.infer<typeof AppActionSchema>;
export interface AppUser {
  id: string;
  email: string;
  role: string;
}
export interface AppQuery {
  where?: Record<string, string | number | boolean | null>;
  limit?: number;
  offset?: number;
  sort?: string;
}
export interface AppQueryResult<T = { id: string } & Record<string, unknown>> {
  records: T[];
  hasMore: boolean;
}
export interface RequirementResult {
  id: string;
  status: 'verified' | 'incomplete' | 'unsupported';
  codeVersionId: string | null;
  evidence: string[];
  capabilities?: {
    requested: (typeof APP_CAPABILITIES)[number][];
    supported: (typeof APP_CAPABILITIES)[number][];
    implemented: (typeof APP_CAPABILITIES)[number][];
    verified: (typeof APP_CAPABILITIES)[number][];
  };
}
