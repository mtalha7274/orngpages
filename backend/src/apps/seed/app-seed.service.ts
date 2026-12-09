import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { In, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import {
  APP_SEED_PATH,
  AppAuthSchema,
  AppSchemaSchema,
  checkSeedRow,
  DEMO_MEMBER_NAME,
  parseSeed,
  resolveSeed,
  SEED_ME,
  seedPhotoQueries,
  seedTryIt,
  slugField,
  withPhotos,
  type AppSchema,
  type AppSeed,
  type ResolvedSeedRow,
} from '@repo/shared/app';
import { AssetsService } from '../../assets/assets.service';
import { pexelsSizedUrl } from '../../assets/pexels-client';
import { CodeSavedHooks } from '../../code/code-saved-hooks';
import { AppConfigService } from '../../config/app-config.service';
import { AppRecordEntity, ProjectFileEntity } from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { AppDbService, type AppScope } from '../app-db.service';
import { DataRefreshScheduler } from '../data-refresh.scheduler';
import { tokenHash } from '../runtime/runtime-auth.service';
import { stateGet, statePut } from '../runtime/runtime-state';
import { demoEmail, dropDemoMember, putDemoMember, type DemoMember } from './demo-member';
import { seedIds } from './seed-ids';

/** What a load did, kept in the preview's state so the next caller with the same files gets it without loading. */
export interface SeedLoadResult {
  /** Rows the seed loaded, per collection (the preview's visitor data and the live content together). */
  rows: Record<string, number>;
  /** Of those, the content samples that went live (marked Sample, for the owner to edit or delete). */
  live?: Record<string, number>;
  /** One line per value or row left out; the rest loaded. */
  problems: string[];
  /** Collections the saved schema doesn't have yet (held back with the run's draft): their rows wait for it. */
  waiting: string[];
  /** The demo member the preview signs in as, when the app has accounts. */
  member: { name: string } | null;
  /** A concrete first thing to try, from the sample data (`seedTryIt`). */
  tryIt: string | null;
}

const FILES = ['app/schema.json', 'app/auth.json', APP_SEED_PATH] as const;
const STATE_KIND = 'seed';
const STATE_KEY = 'loaded';
const PHOTO_WIDTH = 800;
const PEOPLE_RE = /portrait|person|people|woman|women|man|men|face|girl|boy|selfie|headshot/i;

interface LoadedState extends SeedLoadResult {
  hash: string;
  /** The content samples this load put live, so the next load replaces exactly those. */
  liveIds?: string[];
}

/**
 * BUILDER-ENHANCEMENTS J4/J5: loads `app/seed.json` into the app's PREVIEW, every time the seed or the schema it's
 * read against changes (a code save, an undo, the owner's edit). Each load replaces the previous sample rows, finds
 * each `pexels:` photo, signs the demo member's account up and keeps the rows the preview member made themselves (the
 * ids are stable, so their links still point at the same sample rows).
 *
 * Where rows go is decided by collection kind (owner decision 2026-11-10): visitor data (user-data collections, and
 * any row naming `$me` or a demo person) is written only through `withAppScope(projectId, 'preview')`, so sample
 * people never reach the live site and publishing never carries them; the owner's content goes live marked Sample,
 * like the store's catalog, to edit or delete in the dashboard.
 */
@Injectable()
export class AppSeedService implements OnModuleInit {
  private readonly logger = new Logger(AppSeedService.name);
  /** One load at a time per project in this process; another process waits on the advisory lock. */
  private readonly running = new Map<string, Promise<SeedLoadResult | null>>();

  constructor(
    private readonly db: AppDbService,
    private readonly assets: AssetsService,
    private readonly hooks: CodeSavedHooks,
    private readonly config: AppConfigService,
    @InjectRepository(ProjectFileEntity) private readonly files: Repository<ProjectFileEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly refresh: DataRefreshScheduler,
  ) {}

  onModuleInit(): void {
    // Never holds up the save: the runner awaits `ensureLoaded` itself where it needs the rows.
    this.hooks.register(({ projectId }) => {
      void this.ensureLoaded(projectId).catch((error: unknown) =>
        this.logger.warn(
          `app_seed.load_failed projectId=${projectId} ${String(error).slice(0, 200)}`,
        ),
      );
    });
  }

  /** The seed as the preview has it, loading it first when the files changed since. Null: the app has no seed. */
  ensureLoaded(projectId: string): Promise<SeedLoadResult | null> {
    const before = this.running.get(projectId) ?? Promise.resolve(null);
    const next = before.catch(() => null).then(() => this.loadIfChanged(projectId));
    this.running.set(projectId, next);
    void next.finally(() => {
      if (this.running.get(projectId) === next) {
        this.running.delete(projectId);
      }
    });
    return next;
  }

  /** What the last load did, without loading (null before any). */
  async lastLoad(projectId: string): Promise<SeedLoadResult | null> {
    return this.db.withAppScope(projectId, 'preview', (scope) =>
      stateGet<LoadedState>(scope, STATE_KIND, STATE_KEY),
    );
  }

  private async loadIfChanged(projectId: string): Promise<SeedLoadResult | null> {
    if (!this.config.get('core').INTERACTIVE_APPS_ENABLED) {
      return null;
    }
    // SHARED-DATA-PLAN SD4: a project using another's data has its home's records and samples; its own seed file
    // would write into the home's data (its live content too), so it isn't loaded.
    if ((await this.db.dataProjectId(projectId)) !== projectId) {
      return null;
    }
    const rows = await this.files.find({
      where: { projectId, path: In([...FILES]) },
      select: { path: true, content: true },
    });
    const files = new Map(rows.map((row) => [row.path, row.content]));
    const hash = createHash('sha256')
      .update(FILES.map((path) => files.get(path) ?? '').join('\0'))
      .digest('hex');
    const last = await this.lastLoad(projectId);
    if (last && (last as LoadedState).hash === hash) {
      return last;
    }
    if (!files.has(APP_SEED_PATH) && !last) {
      return null;
    }
    return this.load(projectId, files, hash);
  }

  private async load(
    projectId: string,
    files: ReadonlyMap<string, string>,
    hash: string,
  ): Promise<SeedLoadResult> {
    const schema = parseJson(files.get('app/schema.json'), (value) =>
      AppSchemaSchema.safeParse(value),
    );
    const auth = parseJson(files.get('app/auth.json'), (value) => AppAuthSchema.safeParse(value));
    const parsed = parseSeed(files.get(APP_SEED_PATH));
    const ids = seedIds(projectId);
    const resolved = resolveSeed(parsed.seed, schema, ids);
    const problems = [...parsed.problems, ...resolved.problems];
    const photos = await this.findPhotos(seedPhotoQueries(resolved.rows));
    const rows = withPhotos(resolved.rows, (query, use) => {
      const found = photos.get(query) ?? [];
      return found.length > 0 ? found[use % found.length]! : null;
    });
    const me = resolved.people.find((person) => person.key === SEED_ME);
    const name = me?.name?.split(/\s+/)[0] ?? DEMO_MEMBER_NAME;
    const member: DemoMember | null =
      auth && resolved.rows.length > 0
        ? {
            id: ids.person(SEED_ME),
            name,
            email: demoEmail(name),
            userKey: tokenHash(demoEmail(name)),
          }
        : null;
    const assetsBaseUrl = this.config.get('storage').ASSETS_PUBLIC_BASE_URL;
    // Owner decision (2026-11-10): the owner's content goes live, marked Sample (like the store's catalog); visitor
    // data (user-data, or any row naming $me or a demo person) stays in the preview. Decided by collection kind.
    const live: typeof rows = [];
    const preview: typeof rows = [];
    for (const row of rows) {
      const collection = schema!.collections[row.collection]!;
      if (collection.block) {
        problems.push(
          `${row.collection}: the store's own collections are filled by the store setup, not the seed`,
        );
      } else if (collection.kind === 'content' && row.person) {
        problems.push(
          `${row.collection}[${row.index}] left out: content is the owner's, so a row naming a person isn't loaded`,
        );
      } else if (collection.kind === 'content') {
        live.push(row);
      } else {
        preview.push(row);
      }
    }
    const previewRows = this.entities(
      projectId,
      'preview',
      schema!,
      preview,
      problems,
      assetsBaseUrl,
    );
    const liveRows = this.entities(projectId, 'live', schema!, live, problems, assetsBaseUrl);

    const loaded = await this.db.withAppScope(projectId, 'preview', async (scope) => {
      previewOnly(scope);
      await scope.manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `${projectId}:seed`,
      ]);
      const current = await stateGet<LoadedState>(scope, STATE_KIND, STATE_KEY);
      if (current?.hash === hash) {
        return { state: current, fresh: false, previousLive: [] as string[] };
      }
      // The previous samples go; rows the preview's members made themselves stay.
      await scope.manager.query(
        `DELETE FROM app_records WHERE "projectId" = $1 AND env = 'preview' AND sample`,
        [projectId],
      );
      await insertRows(scope, previewRows);
      if (member) {
        await putDemoMember(scope, member, auth!.defaultRole);
      } else {
        await dropDemoMember(scope);
      }
      const state: LoadedState = {
        hash,
        rows: countRows([...previewRows, ...liveRows]),
        live: countRows(liveRows),
        liveIds: liveRows.map((row) => row.id!),
        problems: problems.slice(0, 20),
        waiting: resolved.waiting,
        member: member ? { name: member.name } : null,
        tryIt: seedTryIt(seedOf(parsed.seed, schema), schema),
      };
      await statePut(scope, STATE_KIND, STATE_KEY, state);
      return { state, fresh: true, previousLive: current?.liveIds ?? [] };
    });
    if (loaded.fresh) {
      await this.db.withAppScope(projectId, 'live', async (scope) => {
        await scope.manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `${projectId}:seed-live`,
        ]);
        // The last load's content samples the owner left as they were go; one they edited is theirs (no longer a
        // sample), one they deleted stays deleted (its id is taken, so it isn't added again).
        if (loaded.previousLive.length > 0) {
          await scope.manager.query(
            `DELETE FROM app_records WHERE "projectId" = $1 AND env = 'live' AND sample AND "deletedAt" IS NULL AND id = ANY($2::uuid[])`,
            [projectId, loaded.previousLive],
          );
        }
        await insertRows(scope, liveRows);
      });
      if (liveRows.length > 0 || loaded.previousLive.length > 0) {
        await this.refresh.changed(projectId).catch(() => undefined);
        await this.redis.publish(`app-events:${projectId}:live`, 'changed').catch(() => undefined);
      }
    }
    await this.redis.publish(`app-events:${projectId}:preview`, 'changed').catch(() => undefined);
    const result = loaded.state;
    this.logger.log(
      `app_seed.loaded projectId=${projectId} rows=${Object.values(result.rows).reduce((a, b) => a + b, 0)} live=${Object.values(result.live ?? {}).reduce((a, b) => a + b, 0)} problems=${result.problems.length} waiting=${result.waiting.length}`,
    );
    return result;
  }

  /** The rows as records of `env`, checked against their collection, in the file's order a second apart. */
  private entities(
    projectId: string,
    env: 'live' | 'preview',
    schema: AppSchema,
    rows: readonly ResolvedSeedRow[],
    problems: string[],
    assetsBaseUrl: string,
  ): Partial<AppRecordEntity>[] {
    const out: Partial<AppRecordEntity>[] = [];
    // The file's order is the rows' order (a deck, a thread): a second apart, the last row the newest.
    const start = Date.now() - (rows.length + 60) * 1000;
    const slugs = new Map<string, Set<string>>();
    for (const row of rows) {
      const collection = schema.collections[row.collection]!;
      const values = checkSeedRow(collection, row, problems, { assetsBaseUrl });
      if (!values) {
        continue;
      }
      const data = { ...values.data };
      const slug = slugField(collection);
      if (slug && typeof data[slug[0]] === 'string') {
        const used = slugs.get(row.collection) ?? new Set<string>();
        slugs.set(row.collection, used);
        let candidate = data[slug[0]] as string;
        for (let n = 2; used.has(candidate); n += 1) {
          candidate = `${data[slug[0]] as string}-${n}`;
        }
        used.add(candidate);
        data[slug[0]] = candidate;
      }
      const at = new Date(start + out.length * 1000);
      out.push({
        id: row.id,
        projectId,
        env,
        collection: row.collection,
        data,
        createdBy: row.createdBy,
        slug: slug ? ((data[slug[0]] as string | undefined) ?? null) : null,
        stock: values.stock ?? null,
        position: row.index + 1,
        createdAt: at,
        updatedAt: at,
        sample: true,
      });
    }
    return out;
  }

  /** One stock photo search per query (a handful per seed), several results each so rows don't share a face. */
  private async findPhotos(queries: readonly string[]): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>();
    const seen = new Set<string>();
    for (const query of queries.slice(0, 24)) {
      // eslint-disable-next-line no-await-in-loop -- a few searches, one at a time keeps within the photo API's limits
      const result = await this.assets
        .searchStockPhotos(query, PEOPLE_RE.test(query) ? 'portrait' : 'landscape')
        .catch(() => ({ items: [] }));
      const urls = result.items
        .map((item) => pexelsSizedUrl(item.previewUrl, PHOTO_WIDTH))
        .filter((url) => !seen.has(url));
      for (const url of urls) {
        seen.add(url);
      }
      found.set(query, urls);
    }
    return found;
  }
}

function previewOnly(scope: AppScope): void {
  if (scope.env !== 'preview') {
    throw new Error('Sample rows load into the preview only');
  }
}

function parseJson<T>(
  text: string | undefined,
  parse: (value: unknown) => { success: true; data: T } | { success: false },
): T | null {
  if (!text) {
    return null;
  }
  try {
    const result = parse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/** The seed's collections the schema has (what the preview shows). */
function seedOf(seed: AppSeed, schema: AppSchema | null): AppSeed {
  return Object.fromEntries(Object.entries(seed).filter(([name]) => schema?.collections[name]));
}

/** Inserts the rows; a row the owner made their own (or deleted) keeps its id and is never overwritten. */
async function insertRows(
  scope: AppScope,
  rows: readonly Partial<AppRecordEntity>[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  if (rows.some((row) => row.env !== scope.env)) {
    throw new Error('A seed row went to the wrong environment');
  }
  await scope.records
    .createQueryBuilder()
    .insert()
    .values(
      rows.map((row) => scope.records.create(row)) as QueryDeepPartialEntity<AppRecordEntity>[],
    )
    .orIgnore()
    .execute();
}

function countRows(rows: readonly Partial<AppRecordEntity>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    counts[row.collection!] = (counts[row.collection!] ?? 0) + 1;
  }
  return counts;
}
