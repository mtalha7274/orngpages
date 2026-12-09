import { Injectable, Logger } from '@nestjs/common';
import {
  APP_SEED_PATH,
  type AppCollection,
  type AppSchema,
  AppSchemaSchema,
  type AppSeed,
  formatSeed,
  isPrivateField,
  listedCollections,
  mergeSeeds,
  parseSeed,
  SEED_RULES,
  thinSeedCollections,
} from '@repo/shared/app';
import { isLockedPath, SITE_MANIFEST_PATH } from '@repo/shared';
import { generateText } from 'ai';
import { AiBudgetService } from '../../../ai/ai-budget.service';
import { AiUsageService } from '../../../ai/ai-usage.service';
import type { HostPins } from '../../../ai/host-pins';
import { ModelFactory } from '../../../ai/model.factory';
import { usageFromStep } from '../../../ai/usage-from-step';
import { AppSeedService, type SeedLoadResult } from '../../../apps/seed/app-seed.service';
import { CodeStoreService, type FileEdit } from '../../../code/code-store.service';
import {
  APP_STARTER_HOME,
  seededStarterHome,
  type StarterHomeFields,
} from '../../../code/packs/app-shared';
import type { AgentRunEntity, ProjectEntity } from '../../../database/entities';
import { duringBuildPhase } from '../build-status';
import type { AgentWriter, RunToolState } from '../../tools/ai-sdk-adapter';

/** The cheap call's limits: it writes a few rows of JSON. */
const FILL_MAX_OUTPUT_TOKENS = 6_000;
const FILL_TIMEOUT_MS = 45_000;
/** Rows the call may add per collection. */
const FILL_MAX_ROWS = 8;
const PHOTO_FIELD_RE = /photo|image|avatar|picture|cover|thumb/i;
const NAME_FIELDS = ['name', 'title', 'displayName', 'fullName', 'firstName', 'username'];

export interface AppSeedTurn {
  run: AgentRunEntity;
  project: ProjectEntity;
  state: RunToolState;
  writer: AgentWriter;
  signal: AbortSignal;
  hosts?: HostPins;
  /** What the owner asked for (the planner's brief, else their message), for the cheap call. */
  brief: string;
}

/**
 * BUILDER-ENHANCEMENTS J4: an app's first build, once its write saved. The sample data the model wrote with its screens
 * (`app/seed.json`) is topped up with one cheap call when a collection a screen lists has fewer than five rows (or
 * there's no seed at all), then loaded into the preview (code, preview only), and a starter Home still in place shows
 * the sample rows. Returns the load (its `tryIt` is the reply's concrete "Try it"), or null when the app has no data.
 */
@Injectable()
export class RunAppSeed {
  private readonly logger = new Logger(RunAppSeed.name);

  constructor(
    private readonly code: CodeStoreService,
    private readonly seeds: AppSeedService,
    private readonly models: ModelFactory,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
  ) {}

  async afterFirstBuild(turn: AppSeedTurn): Promise<SeedLoadResult | null> {
    const { project } = turn;
    try {
      const files = await this.code.readFiles(project.id);
      const schema = parseSchema(files.get('app/schema.json'));
      if (!schema) {
        return null;
      }
      const { seed } = parseSeed(files.get(APP_SEED_PATH));
      const listed = listedCollections(files, schema);
      const thin = thinSeedCollections(seed, schema, listed);
      const locks = project.codeLockedPaths ?? [];
      const edits: FileEdit[] = [];
      let next = seed;
      if (thin.length > 0 && !isLockedPath(APP_SEED_PATH, locks)) {
        const extra = await duringBuildPhase(
          turn.writer,
          turn.state,
          'data',
          { samples: schema.collections[thin[0]!]!.label.toLowerCase() },
          () => this.fill(turn, schema, seed, thin),
        );
        if (extra) {
          next = mergeSeeds(seed, extra);
          edits.push({ kind: 'write', path: APP_SEED_PATH, content: formatSeed(next) });
        }
      }
      const home = this.starterHome(files, schema, next, listed);
      if (home && !isLockedPath(home.path, locks) && !isLockedPath(SITE_MANIFEST_PATH, locks)) {
        edits.push(...home.edits);
      }
      if (edits.length > 0) {
        const saved = await this.code.applyEdits(project.id, project.userId, edits, {
          source: 'AI',
          summary: 'Added sample data to the preview',
          runId: turn.run.id,
        });
        if (!saved.ok) {
          this.logger.warn(`agent.app_seed.save_failed runId=${turn.run.id} ${saved.message}`);
        }
      }
      return await this.seeds.ensureLoaded(project.id);
    } catch (error) {
      this.logger.warn(`agent.app_seed.failed runId=${turn.run.id} ${String(error).slice(0, 200)}`);
      return null;
    }
  }

  /** One cheap call (the utility lane, the run's host pins) for the rows `thin` collections lack. Null on any failure. */
  private async fill(
    turn: AppSeedTurn,
    schema: AppSchema,
    seed: AppSeed,
    thin: readonly string[],
  ): Promise<AppSeed | null> {
    const started = Date.now();
    const resolved = this.models.create('utility', { hosts: turn.hosts });
    try {
      const result = await generateText({
        model: resolved.model,
        system:
          'You write sample data for the preview of a small app, as one JSON object and nothing else. Every value fits the schema exactly. Names and text sound real for this app and its audience; no lorem ipsum, no placeholders, no em dashes.',
        prompt: fillPrompt(turn, schema, seed, thin),
        maxOutputTokens: FILL_MAX_OUTPUT_TOKENS,
        providerOptions: resolved.providerOptions,
        temperature: resolved.temperature,
        topP: resolved.topP,
        maxRetries: 1,
        abortSignal: AbortSignal.any([turn.signal, AbortSignal.timeout(FILL_TIMEOUT_MS)]),
      });
      const usage = usageFromStep(result, resolved.modelId);
      turn.state.costUsd += usage.costUsd;
      const billed = (
        result.providerMetadata?.openrouter as { usage?: { cost?: unknown } } | undefined
      )?.usage?.cost;
      await Promise.all([
        this.usage.record({
          userId: turn.run.userId,
          projectId: turn.run.projectId,
          runId: turn.run.id,
          purpose: 'utility',
          model: resolved.modelId,
          usage,
          call: {
            lane: 'seed',
            ms: Date.now() - started,
            ttftMs: null,
            host: null,
            billedUsd: typeof billed === 'number' ? billed : null,
          },
        }),
        usage.costUsd > 0
          ? this.budget.addSpend(turn.run.userId, usage.costUsd)
          : Promise.resolve(),
      ]);
      const extra = parseFill(result.text, thin);
      this.logger.log(
        `agent.app_seed.fill runId=${turn.run.id} model=${resolved.modelId} collections=${thin.join(',')} rows=${Object.values(extra ?? {}).flat().length} costUsd=${usage.costUsd.toFixed(6)}`,
      );
      return extra;
    } catch (error) {
      this.logger.warn(
        `agent.app_seed.fill_failed runId=${turn.run.id} ${String(error).slice(0, 200)}`,
      );
      return null;
    }
  }

  /** J4/J10: the starter Home, still unchanged, swapped for one that lists the main collection's sample rows. */
  private starterHome(
    files: ReadonlyMap<string, string>,
    schema: AppSchema,
    seed: AppSeed,
    listed: readonly string[],
  ): { path: string; edits: FileEdit[] } | null {
    const manifestText = files.get(SITE_MANIFEST_PATH);
    if (!manifestText) {
      return null;
    }
    let manifest: { pages?: { path?: string; file?: string; render?: string; access?: unknown }[] };
    try {
      manifest = JSON.parse(manifestText) as typeof manifest;
    } catch {
      return null;
    }
    const page = manifest.pages?.find((entry) => entry.path === '/');
    if (!page?.file || files.get(page.file) !== APP_STARTER_HOME) {
      return null;
    }
    const fields = starterFields(schema, seed, listed);
    if (!fields) {
      return null;
    }
    page.render = 'app';
    const collection = schema.collections[fields.collection]!;
    if (collection.kind === 'user-data' && files.has('app/auth.json')) {
      page.access = 'signed-in';
    }
    return {
      path: page.file,
      edits: [
        { kind: 'write', path: page.file, content: seededStarterHome(fields) },
        {
          kind: 'write',
          path: SITE_MANIFEST_PATH,
          content: `${JSON.stringify(manifest, null, 2)}\n`,
        },
      ],
    };
  }
}

function parseSchema(text: string | undefined): AppSchema | null {
  if (!text) {
    return null;
  }
  try {
    const parsed = AppSchemaSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A collection's fields a visitor's record carries (no hidden or personal ones). */
function publicFields(collection: AppCollection) {
  return Object.entries(collection.fields).filter(
    ([, field]) => !field.hidden && !isPrivateField(field),
  );
}

/** The collection a seeded starter Home shows: listed, with the most sample rows, one with a photo first. */
export function starterFields(
  schema: AppSchema,
  seed: AppSeed,
  listed: readonly string[],
): StarterHomeFields | null {
  const photoOf = (collection: AppCollection) => {
    const found = publicFields(collection).find(
      ([name, field]) =>
        field.type === 'images' ||
        field.type === 'image' ||
        (field.type === 'url' && PHOTO_FIELD_RE.test(name)),
    );
    return found ? { field: found[0], many: found[1].type === 'images' } : null;
  };
  const candidates = (listed.length > 0 ? listed : Object.keys(seed))
    .filter(
      (name) =>
        schema.collections[name] &&
        !schema.collections[name].block &&
        (seed[name]?.length ?? 0) > 0,
    )
    .toSorted(
      (a, b) =>
        Number(Boolean(photoOf(schema.collections[b]!))) -
          Number(Boolean(photoOf(schema.collections[a]!))) ||
        (seed[b]?.length ?? 0) - (seed[a]?.length ?? 0),
    );
  const name = candidates[0];
  if (!name) {
    return null;
  }
  const collection = schema.collections[name]!;
  const texts = publicFields(collection).filter(([, field]) =>
    ['text', 'longText', 'markdown'].includes(field.type),
  );
  const title =
    (collection.titleField && texts.some(([field]) => field === collection.titleField)
      ? collection.titleField
      : null) ??
    NAME_FIELDS.find((field) => texts.some(([candidate]) => candidate === field)) ??
    texts.find(([field]) => !field.endsWith('Id'))?.[0] ??
    null;
  const detail =
    texts.find(
      ([field, spec]) => field !== title && spec.type !== 'text' && !field.endsWith('Id'),
    )?.[0] ??
    texts.find(([field]) => field !== title && !field.endsWith('Id'))?.[0] ??
    null;
  return { collection: name, label: collection.label, title, photo: photoOf(collection), detail };
}

/** The schema as the cheap call needs it: each collection's kind, preset and fields, compact. */
function schemaLines(schema: AppSchema): string[] {
  return Object.entries(schema.collections)
    .filter(([, collection]) => collection.kind !== 'system')
    .map(([name, collection]) => {
      const fields = Object.entries(collection.fields).map(([field, spec]) => {
        const extra =
          spec.type === 'select' || spec.type === 'multiSelect'
            ? ` ${JSON.stringify(spec.options)}`
            : spec.type === 'relation'
              ? ` to ${spec.to}${spec.many ? ' (list)' : ''}`
              : '';
        return `${field}: ${spec.type}${extra}${spec.required ? ' (required)' : ''}`;
      });
      const access = typeof collection.access === 'string' ? `, ${collection.access}` : '';
      return `- ${name} (${collection.kind}${access}): ${fields.join('; ')}`;
    });
}

function fillPrompt(
  turn: AppSeedTurn,
  schema: AppSchema,
  seed: AppSeed,
  thin: readonly string[],
): string {
  const existing = formatSeed(seed);
  return [
    `The app: ${turn.project.name}. What the owner asked for:`,
    turn.brief.slice(0, 2_000),
    '',
    'Its collections (app/schema.json):',
    ...schemaLines(schema),
    '',
    existing.length > 3
      ? `Sample rows it already has (app/seed.json; reuse their "$key" names to link):\n${existing.slice(0, 5_000)}`
      : 'It has no sample rows yet.',
    '',
    `Write new rows for: ${thin.join(', ')}, so each has 5 to 8 rows in all. The format:`,
    ...SEED_RULES.map((rule) => `- ${rule}`),
    '',
    `Answer with one JSON object, { "<collection>": [rows] }, holding only ${thin.join(', ')}.`,
  ].join('\n');
}

/** The rows of the answer for `thin` collections (at most FILL_MAX_ROWS each), or null when there are none. */
export function parseFill(text: string, thin: readonly string[]): AppSeed | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return null;
  }
  const { seed } = parseSeed(text.slice(start, end + 1));
  const extra: AppSeed = {};
  for (const name of thin) {
    const rows = seed[name]?.slice(0, FILL_MAX_ROWS) ?? [];
    if (rows.length > 0) {
      extra[name] = rows;
    }
  }
  return Object.keys(extra).length > 0 ? extra : null;
}
