import { z } from 'zod';
import { accessRules, AppAccessSchema } from './access-presets';
import { isPrivateField } from './fields';
import { checkRule, RULE_OPERATIONS, type RuleOperation } from './rules/check';
import { parseRule, RuleSyntaxError, type RuleExpr } from './rules/parse';

/**
 * DYNAMIC-SITES-PLAN §4.1: `app/schema.json`, the site's collections, fields, pages and access rules. Written by the
 * AI (and recipes) through the file tools; validated by the build gate; published with each deployment.
 */

export const APP_SCHEMA_PATH = 'app/schema.json';
export const APP_SCHEMA_VERSION = 1;
export const MAX_COLLECTIONS = 30;
export const MAX_FIELDS = 60;

/** Collection names: lowercase, used in `useQuery('products')`. */
export const COLLECTION_NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;
/** Field names: camelCase (`compareAtPrice`). */
export const FIELD_NAME_RE = /^[a-z][a-zA-Z0-9]{0,39}$/;

/** Columns every record has; fields can't use these names. */
export const SYSTEM_FIELDS = [
  'id',
  'createdAt',
  'updatedAt',
  'deletedAt',
  'position',
  'collection',
  // BUILD-DEPTH-PLAN BD2.1: records the AI added as samples.
  'sample',
] as const;
const SYSTEM = new Set<string>(SYSTEM_FIELDS);

/**
 * BUILDER-ENHANCEMENTS J1: what every record has without declaring it, and pages read: `id`, when it was added and last
 * changed (ISO date-times), and `createdBy`, the visitor account that added it (null when the owner did; only on
 * visitor data that signed-in people alone can read, `exposesCreatedBy`). Writes never set them: the platform does.
 */
export const BUILT_IN_FIELDS = ['id', 'createdAt', 'updatedAt', 'createdBy'] as const;

/** Named shapes for `json` fields (validated in records; DY3.1 adds their schemas). */
export const JSON_FIELD_SCHEMAS = ['product-options', 'variant-options'] as const;

const label = z.string().trim().min(1).max(60);
const common = {
  label: label.optional(),
  help: z.string().max(200).optional(),
  required: z.boolean().optional(),
  /** Owner side only: never on pages, in the App API or in caches. */
  hidden: z.boolean().optional(),
  /** Only the platform or the owner sets it; visitors never. */
  readonly: z.boolean().optional(),
  /** Per-field permissions for authenticated user data. Hidden fields are never returned. */
  read: z.string().max(500).optional(),
  write: z.string().max(500).optional(),
  /** Personal data (emails, phones, addresses, names): never public. Emails and phones are personal unless this is
   * `false`. */
  personal: z.boolean().optional(),
};
const textLimits = { min: z.int().min(0).optional(), unique: z.boolean().optional() };
const numberLimits = { min: z.number().optional(), max: z.number().optional() };

export const AppFieldSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    ...common,
    ...textLimits,
    max: z.int().min(1).max(2000).optional(),
    default: z.string().max(2000).optional(),
  }),
  z.object({ type: z.literal('longText'), ...common, max: z.int().min(1).max(20_000).optional() }),
  z.object({ type: z.literal('markdown'), ...common, max: z.int().min(1).max(20_000).optional() }),
  z.object({ type: z.literal('integer'), ...common, ...numberLimits, default: z.int().optional() }),
  z.object({
    type: z.literal('number'),
    ...common,
    ...numberLimits,
    default: z.number().optional(),
  }),
  /** Integer minor units of the site's currency (cents). */
  z.object({
    type: z.literal('money'),
    ...common,
    min: z.int().min(0).optional(),
    max: z.int().optional(),
  }),
  z.object({ type: z.literal('boolean'), ...common, default: z.boolean().optional() }),
  z.object({ type: z.literal('date'), ...common }),
  z.object({ type: z.literal('time'), ...common }),
  z.object({ type: z.literal('datetime'), ...common }),
  z.object({
    type: z.literal('select'),
    ...common,
    options: z.array(z.string().trim().min(1).max(60)).min(1).max(100),
    default: z.string().optional(),
  }),
  z.object({
    type: z.literal('multiSelect'),
    ...common,
    options: z.array(z.string().trim().min(1).max(60)).min(1).max(100),
  }),
  z.object({ type: z.literal('email'), ...common, unique: z.boolean().optional() }),
  z.object({ type: z.literal('phone'), ...common }),
  /** `https:` only. */
  z.object({ type: z.literal('url'), ...common }),
  /** Unique within the collection; made from `from` when empty. */
  z.object({
    type: z.literal('slug'),
    ...common,
    from: z.string().regex(FIELD_NAME_RE).optional(),
  }),
  /** Stored in the typed `stock` column (never below zero); at most one per collection. */
  z.object({ type: z.literal('stock'), ...common }),
  /** A named shape (store options), or free-form JSON (a list of interests) when `schema` is left out (BQ1.2). */
  z.object({ type: z.literal('json'), ...common, schema: z.enum(JSON_FIELD_SCHEMAS).optional() }),
  z.object({ type: z.literal('geo'), ...common }),
  z.object({
    type: z.literal('relation'),
    ...common,
    to: z.string().regex(COLLECTION_NAME_RE),
    many: z.boolean().optional(),
  }),
  /** Asset ids of this project, or Pexels URLs. */
  z.object({ type: z.literal('image'), ...common }),
  z.object({ type: z.literal('images'), ...common, max: z.int().min(1).max(20).optional() }),
]);
export type AppField = z.infer<typeof AppFieldSchema>;
export type AppFieldType = AppField['type'];

/** `/shop/:slug`: a page path whose last part is `:slug`, rendered once per record. */
export const RECORD_PAGE_PATH_RE = /^(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)+\/:slug$/;

const RulesSchema = z
  .object({
    list: z.string().optional(),
    view: z.string().optional(),
    create: z.string().optional(),
    update: z.string().optional(),
    delete: z.string().optional(),
  })
  .strict();

export const AppCollectionSchema = z
  .object({
    label,
    /** `content`: the owner manages it (products). `user-data`: visitors create it (later). `system`: the platform's. */
    kind: z.enum(['content', 'user-data', 'system']),
    /** The recipe block it came from (`products`), so the platform knows what it means. */
    block: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,39}$/)
      .optional(),
    titleField: z.string().regex(FIELD_NAME_RE).optional(),
    fields: z.record(
      z.string().regex(FIELD_NAME_RE, 'Field names are camelCase letters and digits'),
      AppFieldSchema,
    ),
    /** A missing rule means `owner` (deny by default). */
    rules: RulesSchema.default({}),
    /** BUILDER-ENHANCEMENTS J7: a preset (`public`, `members`, `own`, `participants:aId,bId`, `owner`) that stands for
     * the rules; a hand-written rule wins for its operation (`access-presets.ts`). */
    access: AppAccessSchema.optional(),
    order: z.enum(['manual', 'newest', 'oldest']).optional(),
    pages: z
      .object({
        path: z.string().regex(RECORD_PAGE_PATH_RE, 'Record pages look like /shop/:slug'),
        file: z.string().regex(/^src\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.tsx$/),
      })
      .strict()
      .optional(),
    /** Most records this collection may hold (plan limits apply on top). */
    limit: z.int().min(1).max(100_000).optional(),
    actionAccess: z
      .object({
        list: z.array(z.string()).optional(),
        view: z.array(z.string()).optional(),
        create: z.array(z.string()).optional(),
        update: z.array(z.string()).optional(),
        delete: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    unique: z
      .array(z.array(z.string().regex(FIELD_NAME_RE)).min(1).max(5))
      .max(10)
      .optional(),
  })
  .strict();
export type AppCollection = z.infer<typeof AppCollectionSchema>;

export const AppSchemaSchema = z
  .object({
    version: z.literal(APP_SCHEMA_VERSION),
    collections: z.record(
      z.string().regex(COLLECTION_NAME_RE, 'Collection names are lowercase letters, digits and _'),
      AppCollectionSchema,
    ),
  })
  .strict()
  .superRefine((schema, ctx) => {
    const names = Object.keys(schema.collections);
    if (names.length > MAX_COLLECTIONS) {
      ctx.addIssue({
        code: 'custom',
        path: ['collections'],
        message: `At most ${MAX_COLLECTIONS} collections`,
      });
    }
    const pagePaths = new Map<string, string>();
    for (const [name, collection] of Object.entries(schema.collections)) {
      const at = (...path: (string | number)[]) => ['collections', name, ...path];
      const fields = Object.entries(collection.fields);
      if (fields.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: at('fields'),
          message: 'A collection needs at least one field',
        });
      }
      if (fields.length > MAX_FIELDS) {
        ctx.addIssue({
          code: 'custom',
          path: at('fields'),
          message: `At most ${MAX_FIELDS} fields`,
        });
      }
      const slugFields = fields.filter(([, field]) => field.type === 'slug');
      if (fields.filter(([, field]) => field.type === 'stock').length > 1) {
        ctx.addIssue({
          code: 'custom',
          path: at('fields'),
          message: 'A collection can have only one stock field',
        });
      }
      if (slugFields.length > 1) {
        ctx.addIssue({
          code: 'custom',
          path: at('fields'),
          message: 'A collection can have only one slug field',
        });
      }
      for (const [fieldName, field] of fields) {
        if (SYSTEM.has(fieldName)) {
          ctx.addIssue({
            code: 'custom',
            path: at('fields', fieldName),
            message: `"${fieldName}" is reserved`,
          });
        }
        if (field.type === 'relation' && !schema.collections[field.to]) {
          ctx.addIssue({
            code: 'custom',
            path: at('fields', fieldName, 'to'),
            message: `There is no collection "${field.to}"`,
          });
        }
        if (field.type === 'slug' && field.from) {
          const source = collection.fields[field.from];
          if (!source || source.type !== 'text') {
            ctx.addIssue({
              code: 'custom',
              path: at('fields', fieldName, 'from'),
              message: `"${field.from}" must be a text field of this collection`,
            });
          }
        }
        if (
          field.type === 'select' &&
          field.default !== undefined &&
          !field.options.includes(field.default)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: at('fields', fieldName, 'default'),
            message: 'The default must be one of the options',
          });
        }
        if ((field.type === 'stock' || field.type === 'json') && field.required) {
          ctx.addIssue({
            code: 'custom',
            path: at('fields', fieldName, 'required'),
            message: `A ${field.type} field can't be required`,
          });
        }
      }
      if (collection.titleField && !collection.fields[collection.titleField]) {
        ctx.addIssue({
          code: 'custom',
          path: at('titleField'),
          message: `There is no field "${collection.titleField}"`,
        });
      }
      if (collection.pages) {
        if (slugFields.length === 0) {
          ctx.addIssue({
            code: 'custom',
            path: at('pages'),
            message: 'Record pages need a slug field in the collection',
          });
        }
        const other = pagePaths.get(collection.pages.path);
        if (other) {
          ctx.addIssue({
            code: 'custom',
            path: at('pages', 'path'),
            message: `${collection.pages.path} is already used by "${other}"`,
          });
        }
        pagePaths.set(collection.pages.path, name);
      }
      if (collection.kind === 'system') {
        // DY1: only content collections until visitor accounts and system blocks exist.
        ctx.addIssue({
          code: 'custom',
          path: at('kind'),
          message: 'System collections are reserved for the platform',
        });
      }
      for (const constraintFields of collection.unique ?? []) {
        if (constraintFields.some((field) => !collection.fields[field]))
          ctx.addIssue({
            code: 'custom',
            path: at('unique'),
            message: 'Unique constraints must name declared fields',
          });
      }
      for (const [fieldName, field] of Object.entries(collection.fields)) {
        for (const permission of ['read', 'write'] as const) {
          if (field[permission]) {
            const problem = ruleProblem(
              field[permission],
              permission === 'read' ? 'view' : 'update',
              collection,
            );
            if (problem)
              ctx.addIssue({
                code: 'custom',
                path: at('fields', fieldName, permission),
                message: problem,
              });
          }
        }
      }
      const inspectRelated = (expr: RuleExpr) => {
        if (expr.kind === 'call' && expr.name === 'exists') {
          const targetName = expr.args[0]?.kind === 'literal' ? String(expr.args[0].value) : '';
          const target = schema.collections[targetName];
          if (!target)
            ctx.addIssue({
              code: 'custom',
              path: at('rules'),
              message: `Unknown related collection ${targetName}`,
            });
          for (let i = 1; i < expr.args.length; i += 2) {
            const arg = expr.args[i];
            const relatedField = arg?.kind === 'literal' ? String(arg.value) : '';
            if (
              relatedField !== 'id' &&
              !(relatedField === 'createdBy' && target && !target.fields.createdBy) &&
              (!target?.fields[relatedField] || isPrivateField(target.fields[relatedField]))
            )
              ctx.addIssue({
                code: 'custom',
                path: at('rules'),
                // Name the usable fields: a model that wrote exists('matches','matchId',…) fixes it in one try.
                message: `Related rule cannot use ${targetName}.${relatedField}: in exists('${targetName}', field, value, …) each field is one of ${[
                  'id',
                  ...(target?.fields.createdBy ? [] : ['createdBy']),
                  ...Object.entries(target?.fields ?? {})
                    .filter(([, field]) => !isPrivateField(field))
                    .map(([field]) => field),
                ].join(', ')}`,
              });
          }
        }
        if (
          expr.kind === 'and' ||
          expr.kind === 'or' ||
          expr.kind === 'compare' ||
          expr.kind === 'in'
        ) {
          inspectRelated(expr.left);
          inspectRelated(expr.right);
        }
        if (expr.kind === 'not') inspectRelated(expr.expr);
        if (expr.kind === 'call') expr.args.forEach(inspectRelated);
      };
      // J7: the rules an access preset stands for are checked like hand-written ones.
      const preset = accessRules(collection, schema);
      if (preset.problem) {
        ctx.addIssue({ code: 'custom', path: at('access'), message: preset.problem });
      }
      const presetRules = Object.entries(preset.rules).filter(
        ([operation]) => collection.rules[operation as RuleOperation] === undefined,
      );
      for (const [operation, presetRule] of presetRules) {
        const problem = ruleProblem(presetRule, operation as RuleOperation, collection);
        if (problem)
          ctx.addIssue({
            code: 'custom',
            path: at('access'),
            message: `access gives the ${operation} rule "${presetRule}": ${problem}`,
          });
      }
      for (const source of [
        ...Object.values(collection.rules),
        ...presetRules.map(([, presetRule]) => presetRule),
        ...Object.values(collection.fields).flatMap((field) => [field.read, field.write]),
      ])
        if (source) {
          try {
            inspectRelated(parseRule(source));
          } catch {
            /* Existing rule diagnostics report syntax errors below. */
          }
        }
      for (const operation of RULE_OPERATIONS) {
        const source = collection.rules[operation];
        if (source === undefined) {
          continue;
        }
        const problem = ruleProblem(source, operation, collection);
        if (problem) {
          ctx.addIssue({ code: 'custom', path: at('rules', operation), message: problem });
        }
      }
    }
  });
export type AppSchema = z.infer<typeof AppSchemaSchema>;

function ruleProblem(
  source: string,
  operation: RuleOperation,
  collection: AppCollection,
): string | null {
  try {
    return checkRule(parseRule(source), { operation, collection })[0] ?? null;
  } catch (error) {
    if (error instanceof RuleSyntaxError) {
      return `${error.message} (at character ${error.position + 1})`;
    }
    throw error;
  }
}

/** A hand-written rule, else the one the collection's `access` preset stands for (J7), else `owner`. Pass the schema
 * when you have it: presets that go through another collection need it (without it they mean `owner`). */
export function ruleSource(
  collection: AppCollection,
  operation: RuleOperation,
  schema?: AppSchema,
): string {
  return (
    collection.rules[operation] ??
    (collection.access === undefined
      ? undefined
      : accessRules(collection, schema).rules[operation]) ??
    'owner'
  );
}

/** Fields a visitor may ever receive: everything but `hidden` and `personal` ones. */
export function publicFieldNames(collection: AppCollection): string[] {
  return Object.entries(collection.fields)
    .filter(([, field]) => !isPrivateField(field))
    .map(([name]) => name);
}

export { isPrivateField } from './fields';

export function stockFieldName(collection: AppCollection): string | null {
  return Object.entries(collection.fields).find(([, field]) => field.type === 'stock')?.[0] ?? null;
}

export function slugField(
  collection: AppCollection,
): [string, Extract<AppField, { type: 'slug' }>] | null {
  const entry = Object.entries(collection.fields).find(([, field]) => field.type === 'slug');
  return entry ? [entry[0], entry[1] as Extract<AppField, { type: 'slug' }>] : null;
}
