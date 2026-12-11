import { type PlanId } from '@repo/shared/plans';
import {
  APP_SCHEMA_PATH,
  APP_SETTINGS_PATH,
  type AppCollection,
  type AppSchema,
  AppSchemaSchema,
  type AppSettings,
  AppSettingsSchema,
  checkRecordInput,
  type OwnerRecord,
  type RecordProblem,
  slugField,
  stockFieldName,
} from '@repo/shared/app';
import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';
import { appendRecordEvent } from './runtime/runtime-state';
import { In, IsNull } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { EntitlementService } from '../plans/entitlement.service';
import { CodeStoreService } from '../code/code-store.service';
import { AppConfigService } from '../config/app-config.service';
import type {
  AppEnv,
  AppRecordChangeSource,
  AppRecordEntity,
  AppRecordSnapshot,
} from '../database/entities';
import { type AppScope, AppDbService } from './app-db.service';
import { DataRefreshScheduler } from './data-refresh.scheduler';
import { allowanceFullMessage } from './usage/app-allowance.service';
import { ownerAllowance } from '../plans/install-limits';

/** Data changes can be undone this long (§5.1); a nightly sweep removes older change rows and deleted records. */
export const UNDO_DAYS = 30;

function singular(collection: string): string {
  return collection.endsWith('ies') ? `${collection.slice(0, -3)}y` : collection.replace(/s$/, '');
}

/** Most records one call may add, change or remove (one Undo each). */
export const MAX_RECORDS_PER_CALL = 100;

export type AppRecordsErrorCode =
  'NO_APP' | 'NO_COLLECTION' | 'INVALID' | 'NOT_FOUND' | 'LIMIT' | 'TOO_MANY';

export class AppRecordsError extends Error {
  constructor(
    readonly code: AppRecordsErrorCode,
    message: string,
    readonly problems: (RecordProblem & { index?: number })[] = [],
  ) {
    super(message);
  }
}

export interface RecordWriteMeta {
  source: AppRecordChangeSource;
  runId?: string | null;
  userId?: string | null;
}

/** One part of a change: checked before the transaction, written inside it. */
interface WriteStep {
  collection: AppCollection;
  run(scope: AppScope, changeSetId: string): Promise<AppRecordEntity[]>;
}

/** MF6.1: what `change` did, per part, under one change set. */
export interface RecordsChange {
  removed: OwnerRecord[];
  updated: OwnerRecord[];
  added: OwnerRecord[];
  changeSetId: string;
}

export interface WriteResult {
  records: OwnerRecord[];
  /** What Undo reverts (DY2.6). */
  changeSetId: string;
}

function snapshot(record: AppRecordEntity): AppRecordSnapshot {
  return {
    collection: record.collection,
    data: record.data,
    slug: record.slug,
    position: record.position,
    stock: record.stock,
    deletedAt: record.deletedAt ? record.deletedAt.toISOString() : null,
    sample: record.sample,
  };
}

export function toOwnerRecord(collection: AppCollection, record: AppRecordEntity): OwnerRecord {
  const stockField = stockFieldName(collection);
  return {
    id: record.id,
    ...record.data,
    ...(stockField ? { [stockField]: record.stock } : {}),
    position: record.position,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    sample: record.sample,
  };
}

/**
 * DYNAMIC-SITES-PLAN DY2.3/DY2.5: every write to a site's records, whoever makes it (the owner's Products screen, the
 * AI's records tools, imports). Values are checked against the site's current `app/schema.json`; a call is all or
 * nothing, makes one change set (one Undo), and queues the live pages' refresh. Runs on the app role (RLS).
 *
 * The first slice writes `live` data only: there's no separate preview data yet (§15).
 */
@Injectable()
export class AppRecordsService {
  constructor(
    private readonly db: AppDbService,
    private readonly code: CodeStoreService,
    private readonly entitlements: EntitlementService,
    private readonly config: AppConfigService,
    private readonly refresh: DataRefreshScheduler,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** The site's current (saved, maybe unpublished) schema. */
  async schema(projectId: string): Promise<AppSchema | null> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const raw = (await this.code.readFiles(projectId)).get(APP_SCHEMA_PATH);
    if (!raw) {
      return null;
    }
    const parsed = AppSchemaSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  }

  /**
   * TEAMS-PLAN §9 S2, TM8.3: whether a collection's live records are the owner's customers' (sign-ups, bookings,
   * orders: the `customers` right's) rather than the owner's own content (a menu, products). Content only when the
   * saved schema *and* the published one both say so: a member who may change the draft can't relabel customers'
   * data to read it. The store's orders table, absent from the schema, is customers' data.
   */
  async customerData(projectId: string, collection: string): Promise<boolean> {
    if ((await this.schema(projectId))?.collections[collection]?.kind !== 'content') return true;
    const published = await this.db.publishedKinds(await this.db.dataProjectId(projectId));
    return published[collection] !== 'content';
  }

  /**
   * TM8.3: whether someone without `customers` may undo this data change set: a change to the preview's test data, or
   * to the owner's content only. False for an unknown one (the caller's own "not found" follows).
   */
  async undoableWithoutCustomers(projectId: string, changeSetId: string): Promise<boolean> {
    const home = await this.db.dataProjectId(projectId);
    for (const env of ['live', 'preview'] as const) {
      // eslint-disable-next-line no-await-in-loop -- live first, as `revert` does
      const collections = await this.db.withAppScope(home, env, async (scope) =>
        (
          await scope.manager.query<{ collection: string }[]>(
            `SELECT DISTINCT COALESCE(after, before) ->> 'collection' AS collection
               FROM app_record_changes WHERE "projectId" = $1 AND env = $2 AND "changeSetId" = $3`,
            [scope.projectId, scope.env, changeSetId],
          )
        ).map((row) => row.collection),
      );
      if (collections.length === 0) continue;
      if (env === 'preview') return true;
      for (const collection of collections) {
        // eslint-disable-next-line no-await-in-loop -- a change set touches one or two collections
        if (await this.customerData(projectId, collection)) return false;
      }
      return true;
    }
    return true;
  }

  async settings(projectId: string): Promise<AppSettings | null> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const raw = (await this.code.readFiles(projectId)).get(APP_SETTINGS_PATH);
    const parsed = raw ? AppSettingsSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  }

  async collection(projectId: string, name: string): Promise<AppCollection> {
    const schema = await this.schema(projectId);
    if (!schema) {
      throw new AppRecordsError('NO_APP', "This site doesn't have any collections yet.");
    }
    const collection = schema.collections[name];
    if (!collection) {
      throw new AppRecordsError(
        'NO_COLLECTION',
        `There is no collection "${name}" (collections: ${Object.keys(schema.collections).join(', ')}).`,
      );
    }
    return collection;
  }

  async list(
    projectId: string,
    name: string,
    options: {
      search?: string;
      limit?: number;
      offset?: number;
      ids?: string[];
      filter?: 'hidden' | 'out';
      env?: 'live' | 'preview';
    } = {},
  ): Promise<{ records: OwnerRecord[]; total: number }> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const collection = await this.collection(projectId, name);
    return this.db.withAppScope(projectId, options.env ?? 'live', async (scope) => {
      const query = scope.records
        .createQueryBuilder('r')
        .where('r."projectId" = :projectId AND r.env = :env AND r.collection = :collection', {
          ...scope.where,
          collection: name,
        })
        .andWhere('r."deletedAt" IS NULL');
      if (options.ids) {
        query.andWhere('r.id IN (:...ids)', {
          ids: options.ids.length > 0 ? options.ids : [uuidv7()],
        });
      }
      if (options.filter) {
        if (name !== 'products') {
          throw new AppRecordsError('INVALID', 'Product filters only apply to Products.');
        }
        if (options.filter === 'hidden') {
          query.andWhere(`r.data ->> 'active' = :active`, { active: 'false' });
        } else {
          query.andWhere('r.stock = 0');
        }
      }
      const search = options.search?.trim();
      if (search) {
        // Search the title field (or any text in the record when there isn't one).
        const titleField = collection.titleField;
        query.andWhere(
          titleField ? `(r.data ->> :titleField) ILIKE :search` : `r.data::text ILIKE :search`,
          { titleField, search: `%${search.replaceAll(/[%_\\]/g, (match) => `\\${match}`)}%` },
        );
      }
      query
        .orderBy(
          collection.order === 'newest' ? 'r."createdAt"' : 'r.position',
          collection.order === 'newest' ? 'DESC' : 'ASC',
        )
        .addOrderBy('r."createdAt"', 'ASC')
        .addOrderBy('r.id', 'ASC')
        .take(Math.min(options.limit ?? 50, 500))
        .skip(options.offset ?? 0);
      const [rows, total] = await query.getManyAndCount();
      return { records: rows.map((row) => toOwnerRecord(collection, row)), total };
    });
  }

  async create(
    projectId: string,
    userId: string,
    name: string,
    inputs: Record<string, unknown>[],
    meta: RecordWriteMeta,
    options: { sample?: boolean; env?: AppEnv } = {},
  ): Promise<WriteResult> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const env = options.env ?? 'live';
    const step = await this.createStep(projectId, userId, name, inputs, meta, {
      sample: options.sample === true,
      env,
    });
    const { results, changeSetId } = await this.write(projectId, env, [step]);
    return { records: results[0]!, changeSetId };
  }

  /** `create`'s checks, before anything is written; the step writes inside the change's transaction. */
  private async createStep(
    projectId: string,
    userId: string,
    name: string,
    inputs: Record<string, unknown>[],
    meta: RecordWriteMeta,
    options: { sample: boolean; env: AppEnv },
  ): Promise<WriteStep> {
    const { env } = options;
    this.checkCount(inputs.length);
    const schema = await this.schema(projectId);
    const collection = await this.collection(projectId, name);
    const checked = inputs.map((input) =>
      checkRecordInput(collection, input, { partial: false, assetsBaseUrl: this.assetsBaseUrl }),
    );
    this.throwProblems(checked.map((item) => item.problems));
    const limit = await this.recordLimit(userId, env);

    const run = async (scope: AppScope, changeSetId: string) => {
      // UP0.2: the plan's records are for all the owner's projects together.
      const [usage] = await scope.manager.query<{ n: string }[]>(
        `SELECT orngpages_owner_usage($1, $2, 'records')::text AS n`,
        [projectId, env],
      );
      const existing = Number(usage?.n ?? 0);
      if (existing + inputs.length > limit) {
        throw new AppRecordsError(
          'LIMIT',
          env === 'preview'
            ? allowanceFullMessage('records', env, limit)
            : `Your projects can hold ${limit.toLocaleString('en-US')} records together on your plan and have ${existing.toLocaleString('en-US')}. Delete some, or choose a bigger plan on the Billing page.`,
        );
      }
      await this.checkRelations(
        scope,
        schema!,
        collection,
        checked.map((item) => item.values.data),
      );
      const slugs = await this.slugsInUse(scope, name);
      const slug = slugField(collection);
      const [{ max }] = (await scope.manager.query(
        `SELECT COALESCE(MAX(position), 0) AS max FROM app_records WHERE "projectId" = $1 AND env = $2 AND collection = $3`,
        [scope.projectId, scope.env, name],
      )) as [{ max: number | string }];
      const rows = checked.map(({ values }, index) => {
        const data = { ...values.data };
        if (slug && typeof data[slug[0]] === 'string') {
          data[slug[0]] = uniqueSlug(data[slug[0]] as string, slugs);
        }
        return scope.records.create({
          ...scope.where,
          collection: name,
          data,
          slug: slug ? ((data[slug[0]] as string | undefined) ?? null) : null,
          stock: values.stock ?? null,
          position: Number(max) + index + 1,
          sample: options.sample,
        });
      });
      const saved = await scope.records.save(rows);
      await this.recordChanges(
        scope,
        changeSetId,
        saved.map((row) => ({ recordId: row.id, before: null, after: snapshot(row) })),
        meta,
      );
      return saved;
    };
    return { collection, run };
  }

  async update(
    projectId: string,
    name: string,
    patches: { id: string; values: Record<string, unknown> }[],
    meta: RecordWriteMeta,
    env: AppEnv = 'live',
  ): Promise<WriteResult> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const step = await this.updateStep(projectId, name, patches, meta);
    const { results, changeSetId } = await this.write(projectId, env, [step]);
    return { records: results[0]!, changeSetId };
  }

  private async updateStep(
    projectId: string,
    name: string,
    patches: { id: string; values: Record<string, unknown> }[],
    meta: RecordWriteMeta,
  ): Promise<WriteStep> {
    this.checkCount(patches.length);
    const schema = await this.schema(projectId);
    const collection = await this.collection(projectId, name);
    const checked = patches.map((patch) =>
      checkRecordInput(collection, patch.values, {
        partial: true,
        assetsBaseUrl: this.assetsBaseUrl,
      }),
    );
    this.throwProblems(checked.map((item) => item.problems));
    const slug = slugField(collection);

    const run = async (scope: AppScope, changeSetId: string) => {
      const rows = await this.findLive(
        scope,
        name,
        patches.map((patch) => patch.id),
      );
      await this.checkRelations(
        scope,
        schema!,
        collection,
        checked.map((item) => item.values.data),
      );
      const slugs = slug ? await this.slugsInUse(scope, name) : new Set<string>();
      const changes: { recordId: string; before: AppRecordSnapshot; after: AppRecordSnapshot }[] =
        [];
      const saved: AppRecordEntity[] = [];
      for (const [index, patch] of patches.entries()) {
        const row = rows.get(patch.id)!;
        const before = snapshot(row);
        const { values } = checked[index]!;
        const data = { ...row.data, ...values.data };
        if (slug && slug[0] in values.data && data[slug[0]] !== row.slug) {
          slugs.delete(row.slug ?? '');
          data[slug[0]] =
            typeof data[slug[0]] === 'string' ? uniqueSlug(data[slug[0]] as string, slugs) : null;
          row.slug = (data[slug[0]] as string | null) ?? null;
        }
        row.data = data;
        if (values.stock !== undefined) {
          row.stock = values.stock;
        }
        // BD2.1: the owner's edit makes a sample theirs.
        if (meta.source === 'OWNER') {
          row.sample = false;
        }
        // eslint-disable-next-line no-await-in-loop -- one row at a time inside the transaction
        const next = await scope.records.save(row);
        changes.push({ recordId: row.id, before, after: snapshot(next) });
        saved.push(next);
      }
      await this.recordChanges(scope, changeSetId, changes, meta);
      return saved;
    };
    return { collection, run };
  }

  /** BUILD-DEPTH-PLAN BD2.3: removes a collection's sample records in one change (one Undo). */
  async removeSamples(
    projectId: string,
    name: string,
    meta: RecordWriteMeta,
  ): Promise<WriteResult> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    await this.collection(projectId, name);
    const ids = await this.db.withAppScope(projectId, 'live', async (scope) =>
      (
        await scope.records.find({
          select: { id: true },
          where: { ...scope.where, collection: name, sample: true, deletedAt: IsNull() },
          take: MAX_RECORDS_PER_CALL,
        })
      ).map((row) => row.id),
    );
    if (ids.length === 0) {
      throw new AppRecordsError('NOT_FOUND', 'There are no sample records to remove.');
    }
    return this.remove(projectId, name, ids, meta);
  }

  /** BD2.3/BD2.4: sample records left, per collection (only collections that have some). */
  async sampleCounts(projectId: string): Promise<Record<string, number>> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    return this.db.withAppScope(projectId, 'live', async (scope) => {
      const rows = (await scope.manager.query(
        `SELECT collection, COUNT(*)::int AS count FROM app_records
         WHERE "projectId" = $1 AND env = $2 AND sample AND "deletedAt" IS NULL GROUP BY collection`,
        [scope.projectId, scope.env],
      )) as { collection: string; count: number }[];
      return Object.fromEntries(rows.map((row) => [row.collection, row.count]));
    });
  }

  /** Removes records (kept 30 days, so Undo brings them back). */
  async remove(
    projectId: string,
    name: string,
    ids: string[],
    meta: RecordWriteMeta,
    env: AppEnv = 'live',
  ): Promise<WriteResult> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const step = await this.removeStep(projectId, name, ids, meta);
    const { results, changeSetId } = await this.write(projectId, env, [step]);
    return { records: results[0]!, changeSetId };
  }

  private async removeStep(
    projectId: string,
    name: string,
    ids: string[],
    meta: RecordWriteMeta,
  ): Promise<WriteStep> {
    this.checkCount(ids.length);
    const collection = await this.collection(projectId, name);
    const run = async (scope: AppScope, changeSetId: string) => {
      const rows = await this.findLive(scope, name, ids);
      const now = new Date();
      const changes = [...rows.values()].map((row) => {
        const before = snapshot(row);
        return { recordId: row.id, before, after: { ...before, deletedAt: now.toISOString() } };
      });
      await scope.records.update({ ...scope.where, id: In([...rows.keys()]) }, { deletedAt: now });
      await this.recordChanges(scope, changeSetId, changes, meta);
      return [...rows.values()];
    };
    return { collection, run };
  }

  /**
   * MCP-FIRST-PLAN MF6.1: removes, changes and adds records of one collection as one change (one Undo), all or
   * nothing, at most `MAX_RECORDS_PER_CALL` together. Each part is checked as `remove`, `update` and `create` check it.
   */
  async change(
    projectId: string,
    userId: string,
    name: string,
    parts: {
      remove?: string[];
      update?: { id: string; values: Record<string, unknown> }[];
      add?: Record<string, unknown>[];
    },
    meta: RecordWriteMeta,
    env: AppEnv = 'live',
  ): Promise<RecordsChange> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const { remove = [], update = [], add = [] } = parts;
    this.checkCount(remove.length + update.length + add.length);
    const steps: { part: 'removed' | 'updated' | 'added'; step: WriteStep }[] = [];
    if (remove.length > 0) {
      steps.push({ part: 'removed', step: await this.removeStep(projectId, name, remove, meta) });
    }
    if (update.length > 0) {
      steps.push({ part: 'updated', step: await this.updateStep(projectId, name, update, meta) });
    }
    if (add.length > 0) {
      steps.push({
        part: 'added',
        step: await this.createStep(projectId, userId, name, add, meta, { sample: false, env }),
      });
    }
    const { results, changeSetId } = await this.write(
      projectId,
      env,
      steps.map((entry) => entry.step),
    );
    const change: RecordsChange = { removed: [], updated: [], added: [], changeSetId };
    for (const [index, entry] of steps.entries()) {
      change[entry.part] = results[index]!;
    }
    return change;
  }

  /** Runs a change's steps in one transaction under one change set, then queues the pages' refresh. */
  private async write(
    projectId: string,
    env: AppEnv,
    steps: WriteStep[],
  ): Promise<{ results: OwnerRecord[][]; changeSetId: string }> {
    const changeSetId = uuidv7();
    const rows = await this.writeScope(projectId, env, async (scope) => {
      const out: AppRecordEntity[][] = [];
      for (const step of steps) {
        // eslint-disable-next-line no-await-in-loop -- steps run in order inside the transaction
        out.push(await step.run(scope, changeSetId));
      }
      return out;
    });
    await this.changed(projectId, env);
    return {
      results: rows.map((list, index) =>
        list.map((row) => toOwnerRecord(steps[index]!.collection, row)),
      ),
      changeSetId,
    };
  }

  /** DY2.6: recent data change sets, newest first, for `list_recent_changes` and the dashboard. */
  async listChangeSets(
    projectId: string,
    limit = 10,
    /** TM8.3: leave out changes to customers' data (for someone without `customers`). */
    { withoutCustomers = false }: { withoutCustomers?: boolean } = {},
  ): Promise<{ changeSetId: string; summary: string; createdAt: string; source: string }[]> {
    const asked = projectId;
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    const sets = await this.db.withAppScope(projectId, 'live', async (scope) => {
      const rows = (await scope.manager.query(
        `SELECT "changeSetId", min("createdAt") AS "createdAt", min(source) AS source, count(*)::int AS n,
                min((COALESCE(after, before)) ->> 'collection') AS collection,
                array_agg(DISTINCT (COALESCE(after, before)) ->> 'collection') AS collections,
                bool_and(before IS NULL) AS added,
                bool_and(after ->> 'deletedAt' IS NOT NULL AND before ->> 'deletedAt' IS NULL) AS removed,
                bool_and(before ->> 'deletedAt' IS NOT NULL AND after ->> 'deletedAt' IS NULL) AS restored
           FROM app_record_changes
          WHERE "projectId" = $1 AND env = $2 AND "createdAt" > now() - interval '${UNDO_DAYS} days'
          GROUP BY "changeSetId"
          ORDER BY min("createdAt") DESC
          LIMIT $3`,
        [scope.projectId, scope.env, limit],
      )) as {
        changeSetId: string;
        createdAt: Date;
        source: string;
        n: number;
        collection: string;
        collections: string[];
        added: boolean;
        removed: boolean;
        restored: boolean;
      }[];
      return rows.map((row) => ({
        changeSetId: row.changeSetId,
        summary: `${row.added ? 'Added' : row.removed ? 'Removed' : row.restored ? 'Brought back' : 'Changed'} ${row.n} ${row.n === 1 ? singular(row.collection) : row.collection}`,
        createdAt: new Date(row.createdAt).toISOString(),
        source: row.source,
        collections: row.collections,
      }));
    });
    const kept: typeof sets = [];
    for (const set of sets) {
      // eslint-disable-next-line no-await-in-loop -- at most `limit` sets, each one or two collections
      const customers = withoutCustomers && (await this.anyCustomerData(asked, set.collections));
      if (!customers) kept.push(set);
    }
    return kept.map(({ collections: _collections, ...set }) => set);
  }

  private async anyCustomerData(projectId: string, collections: string[]): Promise<boolean> {
    for (const collection of collections) {
      // eslint-disable-next-line no-await-in-loop -- one or two collections
      if (await this.customerData(projectId, collection)) return true;
    }
    return false;
  }

  /**
   * DY2.6: undoes a data change set, field by field: only what that change touched goes back, so undoing a price
   * change never resets stock that orders took since. Records it created are removed; records it removed come back
   * (with a new slug if theirs was taken meanwhile). The undo is itself a change set. Null: no such data change.
   */
  async revert(
    projectId: string,
    changeSetId: string,
    meta: RecordWriteMeta,
  ): Promise<WriteResult | null> {
    // SHARED-DATA-PLAN SD4: a project using another's data reads and writes its home's.
    projectId = await this.db.dataProjectId(projectId);
    // A change to the preview's test data is undone there.
    return (
      (await this.revertIn(projectId, changeSetId, meta, 'live')) ??
      this.revertIn(projectId, changeSetId, meta, 'preview')
    );
  }

  private async revertIn(
    projectId: string,
    changeSetId: string,
    meta: RecordWriteMeta,
    env: AppEnv,
  ): Promise<WriteResult | null> {
    const schema = await this.schema(projectId);
    const undoId = uuidv7();
    const result = await this.writeScope(projectId, env, async (scope) => {
      const changes = await scope.changes.find({
        where: { ...scope.where, changeSetId },
        order: { createdAt: 'ASC' },
      });
      if (changes.length === 0) {
        return null;
      }
      if (changes[0]!.createdAt.getTime() < Date.now() - UNDO_DAYS * 86_400_000) {
        throw new AppRecordsError(
          'NOT_FOUND',
          `Changes older than ${UNDO_DAYS} days can't be undone.`,
        );
      }
      const rows = await scope.records.find({
        where: { ...scope.where, id: In(changes.map((change) => change.recordId)) },
        withDeleted: true,
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      const slugsByCollection = new Map<string, Set<string>>();
      const undo: {
        recordId: string;
        before: AppRecordSnapshot | null;
        after: AppRecordSnapshot | null;
      }[] = [];
      const touched: AppRecordEntity[] = [];
      for (const change of changes.toReversed()) {
        const row = byId.get(change.recordId);
        if (!row) {
          continue;
        }
        const current = snapshot(row);
        if (!change.before) {
          // It was added: remove it.
          if (!row.deletedAt) {
            row.deletedAt = new Date();
          }
        } else {
          const after = change.after ?? change.before;
          const target = change.before;
          for (const key of new Set([...Object.keys(target.data), ...Object.keys(after.data)])) {
            if (JSON.stringify(target.data[key]) !== JSON.stringify(after.data[key])) {
              row.data = { ...row.data, [key]: target.data[key] };
              if (target.data[key] === undefined) {
                delete row.data[key];
              }
            }
          }
          if (target.stock !== after.stock) {
            row.stock = target.stock;
          }
          if (target.position !== after.position) {
            row.position = target.position;
          }
          if (target.sample !== undefined && target.sample !== after.sample) {
            row.sample = target.sample;
          }
          if (target.deletedAt !== after.deletedAt) {
            row.deletedAt = target.deletedAt ? new Date(target.deletedAt) : null;
          }
          if (target.slug !== after.slug || (!row.deletedAt && current.deletedAt)) {
            const collection = schema?.collections[row.collection];
            const slug = collection ? slugField(collection) : null;
            let slugs = slugsByCollection.get(row.collection);
            if (!slugs) {
              // eslint-disable-next-line no-await-in-loop -- once per collection
              slugs = await this.slugsInUse(scope, row.collection);
              slugsByCollection.set(row.collection, slugs);
            }
            slugs.delete(current.slug ?? '');
            const wanted = target.slug ?? row.slug;
            row.slug = wanted && !row.deletedAt ? uniqueSlug(wanted, slugs) : wanted;
            if (slug && row.slug) {
              row.data = { ...row.data, [slug[0]]: row.slug };
            }
          }
        }
        // eslint-disable-next-line no-await-in-loop -- one row at a time inside the transaction
        const saved = await scope.records.save(row);
        undo.push({ recordId: row.id, before: current, after: snapshot(saved) });
        touched.push(saved);
      }
      await this.recordChanges(scope, undoId, undo, meta);
      return touched;
    });
    if (!result) {
      return null;
    }
    await this.changed(projectId, env);
    return {
      records: result.map((row) => {
        const collection = schema?.collections[row.collection];
        return collection
          ? toOwnerRecord(collection, row)
          : {
              id: row.id,
              position: row.position,
              createdAt: '',
              updatedAt: '',
              sample: row.sample,
            };
      }),
      changeSetId: undoId,
    };
  }

  /**
   * DY2.6: the nightly sweep. Change rows older than the Undo window go, and so do records removed before it (they can
   * no longer be brought back). One project at a time on the app role.
   */
  async sweepExpired(projectIds: readonly string[]): Promise<{ changes: number; records: number }> {
    let changes = 0;
    let records = 0;
    for (const projectId of projectIds) {
      // eslint-disable-next-line no-await-in-loop -- one site at a time keeps each transaction small
      const swept = await this.db.withAppScope(projectId, 'live', async (scope) => {
        const [, removedChanges] = (await scope.manager.query(
          `DELETE FROM app_record_changes WHERE "projectId" = $1 AND env = $2 AND "createdAt" < now() - interval '${UNDO_DAYS} days'`,
          [scope.projectId, scope.env],
        )) as [unknown, number];
        const [, removedRecords] = (await scope.manager.query(
          `DELETE FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" < now() - interval '${UNDO_DAYS} days'`,
          [scope.projectId, scope.env],
        )) as [unknown, number];
        return { removedChanges, removedRecords };
      });
      changes += swept.removedChanges;
      records += swept.removedRecords;
    }
    return { changes, records };
  }

  private get assetsBaseUrl(): string {
    return this.config.get('storage').ASSETS_PUBLIC_BASE_URL;
  }

  private checkCount(count: number): void {
    if (count === 0) {
      throw new AppRecordsError('INVALID', 'Nothing to change.');
    }
    if (count > MAX_RECORDS_PER_CALL) {
      throw new AppRecordsError('TOO_MANY', `At most ${MAX_RECORDS_PER_CALL} records at a time.`);
    }
  }

  private throwProblems(problems: RecordProblem[][]): void {
    const all = problems.flatMap((list, index) => list.map((problem) => ({ ...problem, index })));
    if (all.length > 0) {
      const first = all[0]!;
      throw new AppRecordsError(
        'INVALID',
        problems.length > 1 ? `Record ${first.index + 1}: ${first.message}` : first.message,
        all,
      );
    }
  }

  /** OFFER-PLAN OF4 / UP0.2: the account's records for this env, by its plan (the preview's pool too). */
  private async recordLimit(userId: string, env: AppEnv): Promise<number> {
    const plan: PlanId | null = await this.entitlements.currentPlan(userId);
    return ownerAllowance(this.config, env, plan).records;
  }

  private async findLive(
    scope: AppScope,
    name: string,
    ids: string[],
  ): Promise<Map<string, AppRecordEntity>> {
    const unique = [...new Set(ids)];
    const rows = await scope.records.find({
      where: { ...scope.where, collection: name, id: In(unique), deletedAt: IsNull() },
    });
    const found = new Map(rows.map((row) => [row.id, row]));
    const missing = unique.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new AppRecordsError('NOT_FOUND', `No ${name} record with id ${missing.join(', ')}.`);
    }
    return found;
  }

  /** Relation values must point at live records of the related collection. */
  private async checkRelations(
    scope: AppScope,
    schema: AppSchema,
    collection: AppCollection,
    datas: Record<string, unknown>[],
  ): Promise<void> {
    for (const [field, spec] of Object.entries(collection.fields)) {
      if (spec.type !== 'relation' || !schema.collections[spec.to]) {
        continue;
      }
      const ids = [
        ...new Set(
          datas.flatMap((data) => {
            const value = data[field];
            return Array.isArray(value)
              ? (value as string[])
              : typeof value === 'string'
                ? [value]
                : [];
          }),
        ),
      ];
      if (ids.length === 0) {
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- one query per relation field
      const found = await scope.records.find({
        select: { id: true },
        where: { ...scope.where, collection: spec.to, id: In(ids), deletedAt: IsNull() },
      });
      const known = new Set(found.map((row) => row.id));
      const missing = ids.filter((id) => !known.has(id));
      if (missing.length > 0) {
        throw new AppRecordsError(
          'INVALID',
          `${spec.label ?? field}: there is no ${spec.to} record with id ${missing.join(', ')}.`,
          [{ field, message: `unknown ${spec.to} id` }],
        );
      }
    }
  }

  private async slugsInUse(scope: AppScope, name: string): Promise<Set<string>> {
    const rows = (await scope.manager.query(
      `SELECT slug FROM app_records WHERE "projectId" = $1 AND env = $2 AND collection = $3 AND slug IS NOT NULL AND "deletedAt" IS NULL`,
      [scope.projectId, scope.env, name],
    )) as { slug: string }[];
    return new Set(rows.map((row) => row.slug));
  }

  private async recordChanges(
    scope: AppScope,
    changeSetId: string,
    changes: {
      recordId: string;
      before: AppRecordSnapshot | null;
      after: AppRecordSnapshot | null;
    }[],
    meta: RecordWriteMeta,
  ): Promise<void> {
    await scope.changes.save(
      changes.map((change) =>
        scope.changes.create({
          ...scope.where,
          changeSetId,
          recordId: change.recordId,
          before: change.before,
          after: change.after,
          source: meta.source,
          runId: meta.runId ?? null,
          actorUserId: meta.userId ?? null,
        }),
      ),
    );
    if (this.config.get('core').INTERACTIVE_APPS_ENABLED && changes.length) {
      const rows = await scope.records.find({
        where: { ...scope.where, id: In(changes.map((c) => c.recordId)) },
        withDeleted: true,
      });
      const schema = await this.schema(scope.projectId);
      for (const name of new Set(
        rows.filter((row) => !row.deletedAt).map((row) => row.collection),
      )) {
        const col = schema?.collections[name];
        if (col?.kind !== 'user-data') continue;
        const constraints = [
          ...(col.unique ?? []),
          ...Object.entries(col.fields)
            .filter(([, f]) => 'unique' in f && f.unique)
            .map(([key]) => [key]),
        ];
        for (const fields of constraints) {
          const terms = fields.map((_, i) => `data -> $${i + 4}`);
          // Validated field names remain parameters; grouping checks the entire persisted collection.
          // oxlint-disable-next-line no-await-in-loop -- Check constraints in order within the write transaction.
          const duplicates = await scope.manager.query(
            `SELECT 1 FROM app_records WHERE "projectId"=$1 AND env=$2 AND collection=$3 AND "deletedAt" IS NULL
             AND ${terms.map((term) => `${term} IS NOT NULL AND ${term} <> 'null'::jsonb`).join(' AND ')}
             GROUP BY ${terms.join(',')} HAVING count(*)>1 LIMIT 1`,
            [scope.projectId, scope.env, name, ...fields],
          );
          if (duplicates.length)
            throw new AppRecordsError('INVALID', `Duplicate ${fields.join(', ')}`);
        }
      }
      for (const row of rows) {
        const change = changes.find((c) => c.recordId === row.id)!;
        // oxlint-disable-next-line no-await-in-loop -- Event order follows this transaction's record order.
        await appendRecordEvent(
          scope,
          row.collection,
          row.deletedAt ? 'delete' : change.before ? 'update' : 'create',
          row,
        );
      }
    }
  }

  private writeScope<T>(
    projectId: string,
    env: AppEnv,
    work: (scope: AppScope) => Promise<T>,
  ): Promise<T> {
    return this.db.withAppScope(projectId, env, async (scope) => {
      // The same lock the visitor API takes, so the owner's and visitors' writes never interleave.
      if (this.config.get('core').INTERACTIVE_APPS_ENABLED)
        await scope.manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          `${projectId}:${env}`,
        ]);
      return work(scope);
    });
  }
  private async changed(projectId: string, env: AppEnv = 'live'): Promise<void> {
    if (this.config.get('core').INTERACTIVE_APPS_ENABLED)
      await this.redis.publish(`app-events:${projectId}:${env}`, 'changed').catch(() => undefined);
    // Only live data is built into the published pages.
    if (env === 'live') await this.refresh.changed(projectId);
  }
}

/** `silver-ring`, or `silver-ring-2` when taken; adds the result to `taken`. */
export function uniqueSlug(base: string, taken: Set<string>): string {
  let candidate = base;
  for (let n = 2; taken.has(candidate); n += 1) {
    candidate = `${base.slice(0, 76)}-${n}`;
  }
  taken.add(candidate);
  return candidate;
}
