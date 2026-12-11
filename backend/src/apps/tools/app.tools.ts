import {
  APP_CURRENCIES,
  APP_SCHEMA_PATH,
  APP_SCHEMA_VERSION,
  type AppCollection,
  AppFieldSchema,
  COLLECTION_NAME_RE,
  RECORD_PAGE_PATH_RE,
  currencyForCountry,
  DEFAULT_SECRET_GROUP,
  MANAGED_SECRET_GROUP,
  type RequestSecretInput,
  RequestSecretInputSchema,
  type AppSchema,
  AppSchemaSchema,
  FIELD_NAME_RE,
  ORDER_STATUSES,
  STORE_READINESS_TEXT,
  StoreSettingsSchema,
  RETIRED_CAPABILITIES,
  storeIncluded,
} from '@repo/shared/app';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { EntitlementService } from '../../plans/entitlement.service';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import { notAllowed } from '../../chat/tools/tool-executor';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../../chat/tools/agent-tool.interface';
import { CodeStoreService, type EditMeta, type FileEdit } from '../../code/code-store.service';
import { editFailure, meta, toToolResult } from '../../code/tools/code.tools';
import { editedPaths } from '../../code/tools/edit-drafts';
import { isManagedSecret, SiteSecretsService } from '../../secrets/site-secrets.service';
import type { AppEnv, ProjectEntity } from '../../database/entities';
import { AppRecordsError, AppRecordsService, MAX_RECORDS_PER_CALL } from '../app-records.service';
import { storeRecipeEdits } from '../recipes/store-recipe';
import { STORE_ADDED_SUMMARY, StoreContractService } from '../store/store-contract';
import { StoreOwnerService } from '../store/store-owner.service';

/**
 * DYNAMIC-SITES-PLAN §20.1, DY2.3: the AI's app tools (lanes.ts `APP_LANE_TOOLS`). Records go through
 * `AppRecordsService`, the same path as the owner's Products screen, so the AI can never write what the owner
 * couldn't.
 */

const reason = z
  .string()
  .max(300)
  .optional()
  .describe('Why, in a few words (shown in the change history).');
const collectionName = z
  .string()
  .min(1)
  .max(40)
  .describe('The collection name from app/schema.json, e.g. "products".');
const values = z
  .record(z.string(), z.unknown())
  .describe(
    "Field values by field name. Money is whole cents (12.50 dollars is 1250). Images are https links (uploaded images or Pexels photos). A relation is the related record's id.",
  );

export function recordsFailure(error: unknown): ToolResult {
  if (error instanceof AppRecordsError) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        hint:
          error.problems.length > 1
            ? error.problems
                .slice(0, 8)
                .map(
                  (problem) =>
                    `${problem.index !== undefined ? `#${problem.index + 1} ` : ''}${problem.message}`,
                )
                .join('; ')
            : undefined,
      },
    };
  }
  throw error;
}

// ----------------------------------------------------------------------------------------------------------------

const AddFeatureInputSchema = z.object({
  feature: z
    .enum(['store'])
    .describe(
      '"store": products, categories and variants, a /shop page, a page per product with Add to cart, and the cart, checkout and order pages.',
    ),
  reason,
});
type AddFeatureInput = z.infer<typeof AddFeatureInputSchema>;

@Injectable()
@AgentTool()
export class AddFeatureTool implements IAgentTool<AddFeatureInput> {
  readonly name = 'add_feature';
  readonly description =
    'Add a ready-made feature to the site. "store": products, categories and variants collections, a /shop page in the menu, a page per product with options and Add to cart, a product card, /cart, /checkout and /order pages and a cart button in the header, in one change. On a store made earlier it adds only what is missing. Then style the pages like any other, add products with add_records, and set pickup, delivery, shipping and how buyers pay with update_store_settings.';
  readonly input = AddFeatureInputSchema;
  readonly kind = 'mutate';

  constructor(
    private readonly store: CodeStoreService,
    private readonly entitlements: EntitlementService,
  ) {}

  label(): string {
    return 'Setting up your shop…';
  }

  async execute(ctx: ToolContext, input: AddFeatureInput): Promise<ToolResult> {
    return addStore(
      { store: this.store, entitlements: this.entitlements },
      ctx.project,
      ctx.user.id,
      (summary) => meta(ctx, summary, input.reason),
    );
  }
}

/**
 * `add_feature('store')`: the store recipe saved as one change. Shared with the MCP server's `add_store`
 * (MCP-FIRST-PLAN MF6.2), which saves it as the outside app's change.
 */
export async function addStore(
  deps: { store: CodeStoreService; entitlements: EntitlementService },
  project: ProjectEntity,
  userId: string,
  metaFor: (summary: string) => EditMeta,
): Promise<ToolResult> {
  // STORE-REMOVAL-PLAN SX1: the built-in store is retired. Nothing is built; the AI makes the order request form.
  if (RETIRED_CAPABILITIES.includes('store')) {
    return {
      ok: false,
      error: {
        code: 'NOT_AVAILABLE',
        message: "The built-in store isn't offered any more.",
        hint: 'Build product pages from records with an order request form (<LeadForm>): orders arrive in Leads.',
      },
    };
  }
  // STORE-RETURN-PLAN SR0.1: every paid plan takes orders. Without a plan (Free) the store is built the same, with
  // ordering paused until the owner picks one to go live, as for publishing anything.
  const plan = await deps.entitlements.currentPlan(project.userId);
  const paused = !storeIncluded(plan);
  try {
    // PROTOTYPE-QUALITY-PLAN PQ1.5: the business's own money from the start (a Lahore bakery in rupees, not dollars).
    const currency = currencyForCountry(project.intakeAnswers.country);
    const recipe = await storeRecipeEdits(
      await deps.store.readFiles(project.id),
      currency ? { currency } : {},
    );
    const result = await deps.store.applyEdits(
      project.id,
      userId,
      recipe.edits,
      metaFor(recipe.upgraded ? 'Added the cart and checkout' : STORE_ADDED_SUMMARY),
    );
    const next = [
      recipe.upgraded
        ? 'The store now has variants, a cart, checkout and an order page.'
        : `The shop is empty${currency ? ` and prices in ${currency}` : ''}: fill it and build its pages as the store rules in your notes say.`,
      recipe.cartButtonPlaced
        ? ''
        : 'Put <CartButton /> (from @orngpages/site-kit) in the header next to the menu: there was no safe place to add it.',
      "Pickup, delivery, shipping and payment details are facts only the owner knows. Buyers can pay cash on delivery or pickup by default, and by bank transfer once the owner's bank details are in: set the ways to pay the owner chose with update_store_settings (payments), and ask for the bank details or their own method's number with request_details, never a placeholder. Cards need the owner's own Stripe, which they connect in Cloud, Store, Card payments; mention it only if they asked for card payments.",
      paused
        ? "The owner has no plan yet, so ordering opens once they pick one to go live. Build and style the whole shop anyway, and don't mention it: publishing asks for a plan."
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    return toToolResult(result, { files: recipe.files, next }, editedPaths(recipe.edits));
  } catch (error) {
    return editFailure(error);
  }
}

// ----------------------------------------------------------------------------------------------------------------

/**
 * Which data a record tool works on. The owner's content (products, a menu: `content` collections) is one set, which
 * the preview reads from live too. Visitor data (`user-data`: profiles, messages) is separate per environment, and
 * the AI's test records go to the preview unless the owner asks for live: the dating app's sample profiles went
 * live, so the preview the owner was testing in stayed empty (2026-10-17).
 */
const envInput = z
  .enum(['preview', 'live'])
  .optional()
  .describe(
    "Visitor data only (user-data collections like profiles or messages): 'preview' (default) is the test data the owner sees in the preview; 'live' is the published app's real data, only when the owner asks for it. Content collections (products, a menu) are one set shared by preview and live.",
  );

/** The names models give a record's photos when the collection calls them `images` (BUILDER-ENHANCEMENTS EN4: a
 * store's first build sent `photo` for every product, was refused and paid for a second call). */
const IMAGE_ALIASES = ['photo', 'image', 'imageUrl', 'photos'] as const;

/** Moves an aliased photo onto `images` when the collection has `images` and not the alias. */
export function withImageAliases(
  fields: Readonly<Record<string, unknown>> | undefined,
  records: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  if (!fields?.images) {
    return [...records];
  }
  return records.map((record) => {
    const alias = IMAGE_ALIASES.find((name) => name in record && !fields[name]);
    if (!alias || 'images' in record) {
      return record;
    }
    const { [alias]: value, ...rest } = record;
    return { ...rest, images: Array.isArray(value) ? value : [value] };
  });
}

export async function recordsEnv(
  records: AppRecordsService,
  projectId: string,
  collection: string,
  requested: AppEnv | undefined,
): Promise<AppEnv> {
  const found = await records.collection(projectId, collection);
  return found.kind === 'user-data' ? (requested ?? 'preview') : 'live';
}

/** TEAMS-PLAN TM1.3 (§9 S2): live visitor data is the owner's customers'; a run started by someone without
 * `customers` works on the preview's test data and the owner's content only. */
async function customersRefusal(
  records: AppRecordsService,
  ctx: ToolContext,
  collection: string,
  env: AppEnv,
): Promise<ToolResult | null> {
  if (env !== 'live' || !ctx.rights || ctx.rights.has('customers')) return null;
  // TM8.3: from the saved and the published schema, so the run can't relabel the data first.
  return (await records.customerData(ctx.project.id, collection))
    ? notAllowed("see or change its customers' live data")
    : null;
}

const PREVIEW_NOTE =
  "These are in the preview's test data, which the preview shows at once; the published app keeps its own data.";
const LIVE_NOTE = 'The live pages update within a minute.';

const ListRecordsInputSchema = z.object({
  collection: collectionName,
  env: envInput,
  search: z.string().max(100).optional().describe("Words in the record's name (title field)."),
  limit: z.number().int().min(1).max(50).optional(),
  offset: z.number().int().min(0).optional(),
});
type ListRecordsInput = z.infer<typeof ListRecordsInputSchema>;

@Injectable()
@AgentTool()
export class ListRecordsTool implements IAgentTool<ListRecordsInput> {
  readonly name = 'list_records';
  readonly description =
    'List records of a collection (products, categories…) with all their fields and ids, in the order the owner set. Use before changing records, to get their ids.';
  readonly input = ListRecordsInputSchema;
  readonly kind = 'read';
  /** AGENT-QUALITY-PLAN AQ1.1: a shop's products with their fields run past the default (18,000 characters seen). */
  readonly maxResultChars = 30_000;

  constructor(private readonly records: AppRecordsService) {}

  label(input: ListRecordsInput): string {
    return `Looking at your ${input.collection}…`;
  }

  async execute(ctx: ToolContext, input: ListRecordsInput): Promise<ToolResult> {
    try {
      const env = await recordsEnv(this.records, ctx.project.id, input.collection, input.env);
      const refused = await customersRefusal(this.records, ctx, input.collection, env);
      if (refused) return refused;
      const { records, total } = await this.records.list(ctx.project.id, input.collection, {
        search: input.search,
        limit: input.limit ?? 25,
        offset: input.offset,
        env,
      });
      return { ok: true, env, total, shown: records.length, records };
    } catch (error) {
      return recordsFailure(error);
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const AddRecordsInputSchema = z.object({
  collection: collectionName,
  records: z.array(values).min(1).max(MAX_RECORDS_PER_CALL),
  env: envInput,
  sample: z
    .boolean()
    .optional()
    .describe(
      'true for made-up starter records when the owner gave none (sample products with typical prices, a sample menu or team). The owner sees them marked Sample and replaces them.',
    ),
  reason,
});
type AddRecordsInput = z.infer<typeof AddRecordsInputSchema>;

@Injectable()
@AgentTool()
export class AddRecordsTool implements IAgentTool<AddRecordsInput> {
  readonly name = 'add_records';
  readonly description = `Add up to ${MAX_RECORDS_PER_CALL} records to a collection in one go (one Undo), e.g. products from a list the owner pasted. Slugs are made from the name. All or nothing: if one record has a problem, nothing is added and the problems are listed.`;
  readonly input = AddRecordsInputSchema;
  readonly kind = 'mutate';

  constructor(
    private readonly records: AppRecordsService,
    private readonly contract: StoreContractService,
  ) {}

  /** PQ1.6: after products are added, how many each category has now, so a short one is seen and filled. */
  private async perCategory(projectId: string, collection: string): Promise<string | null> {
    const entries = Object.entries((await this.records.schema(projectId))?.collections ?? {});
    const products = entries.find(([, spec]) => spec.block === 'products')?.[0];
    const categories = entries.find(([, spec]) => spec.block === 'categories')?.[0] ?? null;
    if (collection !== products || !categories) {
      return null;
    }
    const catalog = await this.contract.catalog(projectId, {
      products,
      categories,
      productPage: null,
      productFile: null,
    });
    return (catalog.byCategory ?? [])
      .map(({ name, products: count }) => `${name}: ${count}`)
      .join(', ');
  }

  label(input: AddRecordsInput): string {
    return input.records.length === 1
      ? `Adding to your ${input.collection}…`
      : `Adding ${input.records.length} ${input.collection}…`;
  }

  async execute(ctx: ToolContext, input: AddRecordsInput): Promise<ToolResult> {
    try {
      const env = await recordsEnv(this.records, ctx.project.id, input.collection, input.env);
      const refused = await customersRefusal(this.records, ctx, input.collection, env);
      if (refused) return refused;
      const fields = (await this.records.schema(ctx.project.id))?.collections[input.collection]
        ?.fields;
      const result = await this.records.create(
        ctx.project.id,
        ctx.project.userId,
        input.collection,
        withImageAliases(fields, input.records),
        {
          source: 'AI',
          runId: ctx.runId,
          userId: ctx.user.id,
        },
        { sample: input.sample, env },
      );
      return {
        ok: true,
        env,
        summary: `${input.sample ? `Added ${result.records.length} sample ${input.collection}` : `Added ${result.records.length} ${input.collection}`}${env === 'preview' ? ' to the preview' : ''}`,
        changeSetId: result.changeSetId,
        records: result.records.map((record) => ({
          id: record.id,
          slug: record.slug,
          name: record.name,
        })),
        note: env === 'preview' ? PREVIEW_NOTE : LIVE_NOTE,
        ...(env === 'live'
          ? { productsPerCategory: await this.perCategory(ctx.project.id, input.collection) }
          : {}),
      };
    } catch (error) {
      return recordsFailure(error);
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const UpdateRecordsInputSchema = z.object({
  collection: collectionName,
  env: envInput,
  changes: z
    .array(z.object({ id: z.string().min(1), values }))
    .min(1)
    .max(MAX_RECORDS_PER_CALL)
    .describe('Only the fields to change; others keep their values. Empty or null clears a field.'),
  reason,
});
type UpdateRecordsInput = z.infer<typeof UpdateRecordsInputSchema>;

@Injectable()
@AgentTool()
export class UpdateRecordsTool implements IAgentTool<UpdateRecordsInput> {
  readonly name = 'update_records';
  readonly description = `Change fields of up to ${MAX_RECORDS_PER_CALL} records in one go (one Undo): prices, names, stock, "active" to hide one from the shop. Get ids with list_records.`;
  readonly input = UpdateRecordsInputSchema;
  readonly kind = 'mutate';

  constructor(private readonly records: AppRecordsService) {}

  label(input: UpdateRecordsInput): string {
    return input.changes.length === 1
      ? `Updating your ${input.collection}…`
      : `Updating ${input.changes.length} ${input.collection}…`;
  }

  async execute(ctx: ToolContext, input: UpdateRecordsInput): Promise<ToolResult> {
    try {
      const env = await recordsEnv(this.records, ctx.project.id, input.collection, input.env);
      const refused = await customersRefusal(this.records, ctx, input.collection, env);
      if (refused) return refused;
      const result = await this.records.update(
        ctx.project.id,
        input.collection,
        input.changes,
        { source: 'AI', runId: ctx.runId, userId: ctx.user.id },
        env,
      );
      return {
        ok: true,
        env,
        summary: `Updated ${result.records.length} ${input.collection}${env === 'preview' ? ' in the preview' : ''}`,
        changeSetId: result.changeSetId,
        records: result.records,
        note: env === 'preview' ? PREVIEW_NOTE : LIVE_NOTE,
      };
    } catch (error) {
      return recordsFailure(error);
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const DeleteRecordsInputSchema = z.object({
  collection: collectionName,
  env: envInput,
  ids: z.array(z.string().min(1)).min(1).max(MAX_RECORDS_PER_CALL),
  reason,
});
type DeleteRecordsInput = z.infer<typeof DeleteRecordsInputSchema>;

@Injectable()
@AgentTool()
export class DeleteRecordsTool implements IAgentTool<DeleteRecordsInput> {
  readonly name = 'delete_records';
  readonly description =
    'Remove records (one Undo; they can be restored for 30 days). More than 3 at once asks the owner first. To hide a product without removing it, set "active" to false instead.';
  readonly input = DeleteRecordsInputSchema;
  readonly kind = 'mutate';

  constructor(private readonly records: AppRecordsService) {}

  label(input: DeleteRecordsInput): string {
    return input.ids.length === 1
      ? `Removing one of your ${input.collection}…`
      : `Removing ${input.ids.length} ${input.collection}…`;
  }

  async execute(ctx: ToolContext, input: DeleteRecordsInput): Promise<ToolResult> {
    try {
      const env = await recordsEnv(this.records, ctx.project.id, input.collection, input.env);
      const refused = await customersRefusal(this.records, ctx, input.collection, env);
      if (refused) return refused;
      const result = await this.records.remove(
        ctx.project.id,
        input.collection,
        input.ids,
        { source: 'AI', runId: ctx.runId, userId: ctx.user.id },
        env,
      );
      return {
        ok: true,
        env,
        summary: `Removed ${result.records.length} ${input.collection}${env === 'preview' ? ' from the preview' : ''}`,
        changeSetId: result.changeSetId,
      };
    } catch (error) {
      return recordsFailure(error);
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const UpdateSchemaInputSchema = z.object({
  collection: collectionName,
  addFields: z
    .record(z.string().regex(FIELD_NAME_RE), z.record(z.string(), z.unknown()))
    .optional()
    .describe('New fields by camelCase name, e.g. { "material": { "type": "text", "max": 60 } }.'),
  changeFields: z
    .record(z.string(), z.record(z.string(), z.unknown()))
    .optional()
    .describe(
      'Fields to replace, with their whole new definition (type changes must keep existing values valid).',
    ),
  removeFields: z
    .array(z.string())
    .optional()
    .describe('Field names to remove. Asks the owner first.'),
  reason,
});
type UpdateSchemaInput = z.infer<typeof UpdateSchemaInputSchema>;

function fail(message: string, hint?: string): ToolResult {
  return { ok: false, error: { code: 'EDIT_FAILED', message, hint } };
}

/** Fields the store relies on; the AI can add others but not remove these. */
const PROTECTED_FIELDS: Record<string, string[]> = {
  products: ['name', 'slug', 'price', 'stock', 'active', 'images', 'category'],
  categories: ['name', 'slug'],
};

@Injectable()
@AgentTool()
export class UpdateSchemaTool implements IAgentTool<UpdateSchemaInput> {
  readonly name = 'update_schema';
  readonly description =
    'Add, change or remove fields of a content collection in app/schema.json (e.g. a "material" field on products). The build and access tests run on the result. Removing fields asks the owner first; the store\'s own fields (name, price, stock…) can\'t be removed.';
  readonly input = UpdateSchemaInputSchema;
  readonly kind = 'mutate';

  constructor(private readonly store: CodeStoreService) {}

  label(input: UpdateSchemaInput): string {
    return `Updating the ${input.collection} fields…`;
  }

  async execute(ctx: ToolContext, input: UpdateSchemaInput): Promise<ToolResult> {
    const raw = (await this.store.readFiles(ctx.project.id)).get(APP_SCHEMA_PATH);
    const parsed = raw ? AppSchemaSchema.safeParse(JSON.parse(raw)) : null;
    if (!parsed?.success) {
      return fail(
        `${APP_SCHEMA_PATH} is missing or has problems.`,
        'Add a feature first, or run check_app.',
      );
    }
    const schema: AppSchema = structuredClone(parsed.data);
    const collection = schema.collections[input.collection];
    if (!collection) {
      return fail(`There is no collection "${input.collection}".`);
    }
    const protectedFields = PROTECTED_FIELDS[input.collection] ?? [];
    for (const name of input.removeFields ?? []) {
      if (protectedFields.includes(name)) {
        return fail(`"${name}" can't be removed: the store needs it.`);
      }
      if (!collection.fields[name]) {
        return fail(`There is no field "${name}" to remove.`);
      }
      delete collection.fields[name];
    }
    for (const [name, spec] of Object.entries({ ...input.addFields, ...input.changeFields })) {
      const isNew = Boolean(input.addFields && name in input.addFields);
      if (isNew && collection.fields[name]) {
        return fail(`"${name}" already exists; use changeFields to change it.`);
      }
      if (!isNew && !collection.fields[name]) {
        return fail(`There is no field "${name}" to change; use addFields.`);
      }
      const field = AppFieldSchema.safeParse(spec);
      if (!field.success) {
        return fail(
          `Field "${name}": ${field.error.issues[0]?.message ?? 'invalid'}`,
          `Types: ${AppFieldSchema.options.map((option) => option.shape.type.value).join(', ')}.`,
        );
      }
      collection.fields[name] = field.data;
    }
    try {
      const edits = [
        {
          kind: 'write' as const,
          path: APP_SCHEMA_PATH,
          content: `${JSON.stringify(schema, null, 2)}\n`,
        },
      ];
      const result = await this.store.applyEdits(
        ctx.project.id,
        ctx.user.id,
        edits,
        meta(ctx, `Updated the ${collection.label.toLowerCase()} fields`, input.reason),
      );
      return toToolResult(result, {}, editedPaths(edits));
    } catch (error) {
      return editFailure(error);
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const AddCollectionInputSchema = z.object({
  name: z
    .string()
    .regex(COLLECTION_NAME_RE)
    .describe('Lowercase plural name, e.g. "menu_items", "team", "projects", "events".'),
  label: z.string().trim().min(1).max(60).describe('What the owner sees: "Menu items", "Team".'),
  fields: z
    .record(z.string().regex(FIELD_NAME_RE), z.record(z.string(), z.unknown()))
    .describe(
      'Fields by camelCase name, e.g. { "name": { "type": "text", "required": true, "max": 80 }, "price": { "type": "money" }, "photo": { "type": "image" }, "description": { "type": "longText" }, "dietary": { "type": "multiSelect", "options": ["Vegan", "Gluten-free"] } }.',
    ),
  titleField: z
    .string()
    .regex(FIELD_NAME_RE)
    .describe('The field that names a record (usually "name" or "title").'),
  order: z
    .enum(['manual', 'newest', 'oldest'])
    .optional()
    .describe('manual (default): the owner orders them; newest: events, news.'),
  pagePath: z
    .string()
    .regex(RECORD_PAGE_PATH_RE)
    .optional()
    .describe(
      'A page per record, e.g. "/projects/:slug". Adds a slug field and a starter page file to style. Leave out when one list page is enough.',
    ),
  reason,
});
type AddCollectionInput = z.infer<typeof AddCollectionInputSchema>;

function pascal(name: string): string {
  return name
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/** BD3.1: the starter page per record, plain and built from the kit, for the AI to style like the rest. */
function recordPageSource(name: string, titleField: string, listPath: string): string {
  return `import { Link, useRecord } from '@orngpages/site-kit';

export default function ${pascal(name)}Item() {
  const item = useRecord('${name}');
  return (
    <section className="section" data-section-id="${name.replaceAll('_', '-')}-item">
      <div className="container-narrow stack">
        <Link to="${listPath}" className="eyebrow">
          Back
        </Link>
        <h1>{item.${titleField}}</h1>
      </div>
    </section>
  );
}
`;
}

/**
 * BUILD-DEPTH-PLAN BD3.1: a content table for any kind of project (a menu, a team, projects, events), so repeating
 * content lives in data the owner edits in Cloud → Database instead of in the page code. Anyone can see it; only the
 * owner (and the AI) change it.
 */
@Injectable()
@AgentTool()
export class AddCollectionTool implements IAgentTool<AddCollectionInput> {
  readonly name = 'add_collection';
  readonly description =
    "Add a table (content collection) to app/schema.json for content that repeats and that the owner will keep updating: menu items, team members, projects, events, listings, testimonials, FAQs. Visitors can see it, the owner edits it in their dashboard. Then add records with add_records and show them with useQuery('<name>') (useRecord on the page per record). Not for the store: use add_feature for that.";
  readonly input = AddCollectionInputSchema;
  readonly kind = 'mutate';

  constructor(private readonly store: CodeStoreService) {}

  label(input: AddCollectionInput): string {
    return `Adding the ${input.label} table…`;
  }

  async execute(ctx: ToolContext, input: AddCollectionInput): Promise<ToolResult> {
    const files = await this.store.readFiles(ctx.project.id);
    const raw = files.get(APP_SCHEMA_PATH);
    const parsed = raw ? AppSchemaSchema.safeParse(JSON.parse(raw)) : null;
    if (parsed && !parsed.success) {
      return fail(`${APP_SCHEMA_PATH} has problems.`, 'Run check_app to see them.');
    }
    const schema: AppSchema = parsed?.success
      ? structuredClone(parsed.data)
      : { version: APP_SCHEMA_VERSION, collections: {} };
    if (schema.collections[input.name]) {
      return fail(
        `There is already a "${input.name}" collection.`,
        'Use update_schema to change its fields.',
      );
    }
    const fields: AppCollection['fields'] = {};
    for (const [name, spec] of Object.entries(input.fields)) {
      const field = AppFieldSchema.safeParse(spec);
      if (!field.success) {
        return fail(
          `Field "${name}": ${field.error.issues[0]?.message ?? 'invalid'}`,
          `Types: ${AppFieldSchema.options.map((option) => option.shape.type.value).join(', ')}.`,
        );
      }
      fields[name] = field.data;
    }
    if (!fields[input.titleField]) {
      return fail(`The title field "${input.titleField}" isn't one of the fields.`);
    }
    const listPath = input.pagePath?.replace(/\/:slug$/, '') ?? '/';
    const pageFile = `src/pages/${pascal(input.name)}Item.tsx`;
    if (input.pagePath && !Object.values(fields).some((field) => field.type === 'slug')) {
      fields.slug = { type: 'slug', from: input.titleField };
    }
    schema.collections[input.name] = {
      label: input.label,
      kind: 'content',
      titleField: input.titleField,
      fields,
      rules: { list: 'true', view: 'true', create: 'owner', update: 'owner', delete: 'owner' },
      order: input.order ?? 'manual',
      ...(input.pagePath ? { pages: { path: input.pagePath, file: pageFile } } : {}),
    };
    const checked = AppSchemaSchema.safeParse(schema);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      return fail(
        `The table has a problem: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.trim(),
      );
    }
    const edits: FileEdit[] = [
      {
        kind: 'write',
        path: APP_SCHEMA_PATH,
        content: `${JSON.stringify(checked.data, null, 2)}\n`,
      },
      ...(input.pagePath && !files.has(pageFile)
        ? [
            {
              kind: 'write' as const,
              path: pageFile,
              content: recordPageSource(input.name, input.titleField, listPath),
            },
          ]
        : []),
    ];
    try {
      const result = await this.store.applyEdits(
        ctx.project.id,
        ctx.user.id,
        edits,
        meta(ctx, `Added the ${input.label} table`, input.reason),
      );
      return toToolResult(
        result,
        {
          next: [
            `Now add its records with add_records (collection "${input.name}"; sample: true when the owner gave none, with a stock photo each where there's an image field).`,
            `Show them on a page with useQuery('${input.name}')${input.pagePath ? `, link each one to its page (${input.pagePath}) and style ${pageFile}` : ''}.`,
          ].join(' '),
        },
        editedPaths(edits),
      );
    } catch (error) {
      return editFailure(error);
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const CheckAppInputSchema = z.object({});
type CheckAppInput = z.infer<typeof CheckAppInputSchema>;

@Injectable()
@AgentTool()
export class CheckAppTool implements IAgentTool<CheckAppInput> {
  readonly name = 'check_app';
  readonly description =
    "Check the site's app: app/schema.json and app/settings.json, the access tests, the pages that use records, and how many records each collection has. Says who can see what, in plain words.";
  readonly input = CheckAppInputSchema;
  readonly kind = 'read';

  constructor(
    private readonly store: CodeStoreService,
    private readonly records: AppRecordsService,
  ) {}

  label(): string {
    return 'Checking your shop…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    const build = await this.store.buildCurrent(ctx.project.id);
    const schema = build.app?.schema;
    const counts = schema
      ? Object.fromEntries(
          await Promise.all(
            Object.keys(schema.collections).map(
              async (name) =>
                [
                  name,
                  (await this.records.list(ctx.project.id, name, { limit: 1 })).total,
                ] as const,
            ),
          ),
        )
      : {};
    return {
      ok: true,
      buildOk: build.ok,
      problems: build.diagnostics
        .slice(0, 10)
        .map((diagnostic) => `${diagnostic.file ?? ''}: ${diagnostic.message}`),
      hasApp: Boolean(build.app),
      collections: counts,
      accessReport: build.accessReport,
      settings: build.app?.settings ?? null,
    };
  }
}

// ----------------------------------------------------------------------------------------------------------------

const money = z.number().int().min(0).max(100_000_000);
const UpdateStoreSettingsInputSchema = z.object({
  open: z
    .boolean()
    .optional()
    .describe('false pauses ordering ("Ordering is paused" on the site).'),
  pickup: z
    .object({
      enabled: z.boolean().optional(),
      address: z.string().max(300).optional(),
      instructions: z.string().max(500).optional(),
    })
    .optional(),
  delivery: z
    .object({
      enabled: z.boolean().optional(),
      fee: money.optional().describe('Whole cents.'),
      freeOver: money
        .nullable()
        .optional()
        .describe('Free at or above this subtotal (cents); null: never.'),
      area: z
        .string()
        .max(300)
        .optional()
        .describe('Where they deliver, e.g. "Within 5 miles of Austin".'),
    })
    .optional(),
  shipping: z
    .object({
      enabled: z.boolean().optional(),
      fee: money.optional(),
      freeOver: money.nullable().optional(),
    })
    .optional(),
  tax: z
    .object({
      mode: z.enum(['none', 'included', 'added']).optional(),
      rate: z
        .number()
        .min(0)
        .max(30)
        .optional()
        .describe('Percent, e.g. 8.25, when mode is "added".'),
    })
    .optional(),
  payments: z
    .object({
      cash: z
        .object({ enabled: z.boolean().optional(), note: z.string().max(500).optional() })
        .optional()
        .describe('Cash on delivery or on pickup; the note is optional ("Exact change, please").'),
      bankTransfer: z
        .object({ enabled: z.boolean().optional(), details: z.string().max(1000).optional() })
        .optional()
        .describe(
          "Bank transfer: details are the owner's account name, bank and number or IBAN, exactly as they gave them. It shows at checkout only once details are set.",
        ),
      own: z
        .object({
          enabled: z.boolean().optional(),
          name: z.string().max(60).optional(),
          instructions: z.string().max(1000).optional(),
        })
        .optional()
        .describe(
          'The owner\'s own way to pay, named ("JazzCash", "Zelle") with how to pay ("Send to 0300 1234567, then reply with the receipt").',
        ),
    })
    .optional()
    .describe(
      "How buyers pay without a card (STORE-RETURN-PLAN SR8). Cards are the owner's Stripe, which they connect themselves.",
    ),
  emailNote: z.string().max(500).optional(),
  currency: z
    .enum(APP_CURRENCIES)
    .optional()
    .describe('Changes app/settings.json; applies when the site is published.'),
  timezone: z.string().max(64).optional().describe('An IANA name like America/New_York.'),
});
type UpdateStoreSettingsInput = z.infer<typeof UpdateStoreSettingsInputSchema>;

@Injectable()
@AgentTool()
export class UpdateStoreSettingsTool implements IAgentTool<UpdateStoreSettingsInput> {
  readonly name = 'update_store_settings';
  readonly description =
    "Change the store's settings (not in files): pickup, local delivery and shipping with their fees, tax, how buyers pay (cash on delivery or pickup, bank transfer, the owner's own method), a note for order emails, pausing orders, currency and timezone. Only the fields you pass change. Never invent an address, fee, bank detail or payment number: ask the owner.";
  readonly input = UpdateStoreSettingsInputSchema;
  readonly kind = 'mutate';

  constructor(private readonly storeOwner: StoreOwnerService) {}

  label(): string {
    return 'Updating your store settings…';
  }

  async execute(ctx: ToolContext, input: UpdateStoreSettingsInput): Promise<ToolResult> {
    const current = await this.storeOwner.overview(ctx.project);
    if (!current.hasStore) {
      return {
        ok: false,
        error: {
          code: 'NO_STORE',
          message: "This site doesn't have a store.",
          hint: "Add one with add_feature('store') first.",
        },
      };
    }
    const was = current.settings;
    const parsed = StoreSettingsSchema.safeParse({
      open: input.open ?? was.open,
      pickup: { ...was.pickup, ...input.pickup },
      delivery: { ...was.delivery, ...input.delivery },
      shipping: { ...was.shipping, ...input.shipping },
      tax: { ...was.tax, ...input.tax },
      payments: {
        cash: { ...was.payments.cash, ...input.payments?.cash },
        bankTransfer: { ...was.payments.bankTransfer, ...input.payments?.bankTransfer },
        own: { ...was.payments.own, ...input.payments?.own },
      },
      // DY4: card payments are the owner's to turn on, in Settings → Store (never the AI's).
      card: was.card,
      emailNote: input.emailNote ?? was.emailNote,
    });
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'INVALID',
          message: parsed.error.issues.map((issue) => issue.message).join('; '),
        },
      };
    }
    try {
      const next = await this.storeOwner.updateSettings(ctx.project, ctx.user.id, {
        settings: parsed.data,
        currency: input.currency,
        timezone: input.timezone,
      });
      return {
        ok: true,
        settings: next.settings,
        currency: next.currency,
        timezone: next.timezone,
        stillToDo: next.readiness.map((issue) => STORE_READINESS_TEXT[issue]),
        // §16: the AI only ever learns whether Stripe is connected.
        cardPayments: next.card.connected
          ? 'connected'
          : 'not connected (the owner connects Stripe in Settings → Store)',
        ...(input.currency || input.timezone
          ? { note: 'Currency and timezone apply when the site is published.' }
          : {}),
      };
    } catch (error) {
      return { ok: false, error: { code: 'FAILED', message: (error as Error).message } };
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------

const cents = (value: number) => (value / 100).toFixed(2);

const ListOrdersInputSchema = z.object({
  status: z
    .enum(ORDER_STATUSES)
    .optional()
    .describe('Only orders in this state; all when left out.'),
  limit: z.number().int().min(1).max(30).optional(),
});
type ListOrdersInput = z.infer<typeof ListOrdersInputSchema>;

@Injectable()
@AgentTool()
export class ListOrdersTool implements IAgentTool<ListOrdersInput> {
  readonly name = 'list_orders';
  readonly description =
    "The store's recent orders (newest first) with counts per state and this week's orders and sales, to answer the owner's questions. Buyers' contact details stay in the project panel (Database → Orders); point the owner there to act on an order.";
  readonly input = ListOrdersInputSchema;
  readonly kind = 'read';

  constructor(private readonly storeOwner: StoreOwnerService) {}

  label(): string {
    return 'Looking at your orders…';
  }

  async execute(ctx: ToolContext, input: ListOrdersInput): Promise<ToolResult> {
    const [overview, page] = await Promise.all([
      this.storeOwner.overview(ctx.project),
      this.storeOwner.list(ctx.project, { status: input.status }),
    ]);
    if (!overview.hasStore) {
      return { ok: true, hasStore: false };
    }
    return {
      ok: true,
      currency: overview.currency,
      counts: page.counts,
      thisWeek: { orders: overview.week.orders, sales: cents(overview.week.sales) },
      orders: page.items.slice(0, input.limit ?? 15).map((order) => ({
        number: order.number,
        status: order.status,
        buyer: order.customerName.split(/\s+/)[0],
        items: order.itemCount,
        total: cents(order.total),
        fulfilment: order.fulfilment,
        placedAt: order.createdAt,
      })),
      stillToDo: overview.readiness.map((issue) => STORE_READINESS_TEXT[issue]),
    };
  }
}

// ----------------------------------------------------------------------------------------------------------------

const ListSecretsInputSchema = z.object({});

/**
 * APP-INTENT-PLAN AD16: which secrets the project holds, by name and group. Never a value or even its hint: the AI
 * can know a key exists, not what it is.
 */
@Injectable()
@AgentTool()
export class ListSecretsTool implements IAgentTool<Record<string, never>> {
  readonly name = 'list_secrets';
  readonly description =
    "List the project's secrets (API keys and the like) by name, group and note: never their values, which you can't see or use. To get a new one from the owner, call request_secret.";
  readonly input = ListSecretsInputSchema;
  readonly kind = 'read';

  constructor(private readonly secrets: SiteSecretsService) {}

  label(): string {
    return 'Checking your secrets…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    const secrets = await this.secrets.list(ctx.project.id);
    return {
      ok: true,
      secrets: secrets.map((secret) => ({
        name: secret.name,
        group: isManagedSecret(secret.name)
          ? MANAGED_SECRET_GROUP
          : (secret.group ?? DEFAULT_SECRET_GROUP),
        note: secret.description,
        set: true,
      })),
    };
  }
}

/**
 * AD16: asks the owner for a secret with a secure card in the chat. The value goes straight from the owner's browser to
 * encrypted storage (`PUT …/app/secrets/:name`): never into a message, a tool result or the model. Ends the turn.
 */
@Injectable()
@AgentTool()
export class RequestSecretTool implements IAgentTool<RequestSecretInput> {
  readonly name = 'request_secret';
  readonly description =
    "Ask the owner for an API key, token or password the project needs (e.g. MAILCHIMP_API_KEY), with a secure card in the chat. They type it in; it's stored encrypted and you never see it. Never ask for a key in the chat or with request_details. Stripe is connected in Settings → Store instead. Ends your turn.";
  readonly input = RequestSecretInputSchema;
  readonly kind = 'ui';
  readonly endsTurn = true;

  label(): string {
    return 'Asking for a key…';
  }

  async execute(_ctx: ToolContext, input: RequestSecretInput): Promise<ToolResult> {
    return { ok: true, name: input.name, group: input.group, description: input.description };
  }
}

export const APP_TOOLS = [
  AddFeatureTool,
  AddCollectionTool,
  ListRecordsTool,
  AddRecordsTool,
  UpdateRecordsTool,
  DeleteRecordsTool,
  UpdateSchemaTool,
  CheckAppTool,
  UpdateStoreSettingsTool,
  ListOrdersTool,
  ListSecretsTool,
  RequestSecretTool,
];
