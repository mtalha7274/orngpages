/* oxlint-disable no-await-in-loop -- Database transactions, dependent workflows and browser journeys require ordered operations. */
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { IsNull } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import {
  type AppCollection,
  type AppDefinition,
  type AppQuery,
  type AppQueryResult,
  type AppUser,
  BUILT_IN_FIELDS,
  checkRecordInput,
  exposesCreatedBy,
  compileRuleToSql,
  isPrivateField,
  loadRule,
  ruleSource,
  type RuleCaller,
  type RuleOperation,
  resolveAccess,
  type RuleRecord,
} from '@repo/shared/app';
import { AppDbService, type AppScope } from '../app-db.service';
import { AppAllowanceService, assertRecordRoom } from '../usage/app-allowance.service';
import { AppRecordEntity } from '../../database/entities';
import { stateGet, statePut, appendRecordEvent } from './runtime-state';
import { expression } from './expression';

export interface RuntimeSite {
  /** The project whose data this is: the site's own, or its data home's (SHARED-DATA-PLAN SD3). */
  projectId: string;
  /** SD3: the site the visitor is on, when it uses another project's data (`projectId` is then the home's). Its own
   * name signs its emails. */
  siteProjectId?: string;
  env: 'live' | 'preview';
  definition: AppDefinition;
  /**
   * BUILDER-ENHANCEMENTS K2: the builder's preview of an app on sample data (`app/data.json`). Set only by the preview
   * branch of `RuntimeSiteGuard`, never for a live site; kept when the preview reads content from live (`readEnv`),
   * which is the owner's own content in their own preview.
   */
  sample?: true;
}
export type RuntimeCaller = RuleCaller & {
  auth: AppUser | null;
  action?: string;
  /** Set only on an action's own `query` steps: they read every record of the collection (see `action`). */
  actionRead?: boolean;
};
/** Records an action's query steps read, by id, so its result can be cut to what the caller may read. */
type ActionReads = Map<string, { col: AppCollection; row: AppRecordEntity }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** J1: fields the platform sets; a write that sends them isn't refused, they're just not taken. */
const BUILT_IN = new Set<string>(BUILT_IN_FIELDS);
const isoTime = (value: Date | string) => (value instanceof Date ? value.toISOString() : value);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const OPEN_RULES = { list: 'true', view: 'true', create: 'true', update: 'true', delete: 'true' };
const sampleCollections = new WeakMap<AppCollection, AppCollection>();
/** The open copies `sampleAccess` made: their visitor data still says who added each record, as the types promise. */
const openCollections = new WeakSet<AppCollection>();

/**
 * K2: a collection as a sample-mode preview runs it: every rule `true`, no field rules, personal fields readable
 * (hidden ones stay owner-only). Writes still need a signed-in visitor and visitor data (`mutateIn`), as everywhere.
 */
export function sampleAccess(collection: AppCollection): AppCollection {
  let open = sampleCollections.get(collection);
  if (!open) {
    open = {
      ...collection,
      rules: OPEN_RULES,
      access: undefined,
      actionAccess: undefined,
      fields: Object.fromEntries(
        Object.entries(collection.fields).map(([name, field]) => {
          const { read: _read, write: _write, ...rest } = field;
          return [
            name,
            field.type === 'email' || field.type === 'phone' || field.personal
              ? { ...rest, personal: false }
              : rest,
          ];
        }),
      ),
    };
    sampleCollections.set(collection, open);
    openCollections.add(open);
  }
  return open;
}

@Injectable()
export class RuntimeDataService {
  constructor(
    private readonly db: AppDbService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly allowances: AppAllowanceService,
  ) {}

  /** The collection with its `access` preset turned into rules (J7), so every check below reads plain rules. In a
   * sample-mode preview (K2), with every rule open: the demo member and the preview's test accounts read and write any
   * record, so a screen's own logic (a like back makes a match) never trips on a rule that isn't written yet. */
  collection(site: RuntimeSite, name: string): AppCollection {
    const schema = site.definition.schema;
    const collection = schema ? resolveAccess(schema).collections[name] : undefined;
    if (!collection) throw new NotFoundException('Collection not found');
    return site.sample ? sampleAccess(collection) : collection;
  }
  /**
   * The environment a collection is read from. The owner's content (products, a menu, J4's content samples) is one
   * set: the preview reads it from live. Visitor data stays separate per environment.
   */
  async readEnv(site: RuntimeSite, name: string): Promise<'live' | 'preview'> {
    return site.env === 'preview' && this.collection(site, name).kind === 'content'
      ? 'live'
      : site.env;
  }
  private grant(col: AppCollection, operation: RuleOperation, caller: RuntimeCaller): boolean {
    if (!caller.action) return false;
    if (caller.actionRead && operation === 'list') return true;
    return Boolean(col.actionAccess?.[operation]?.includes(caller.action));
  }
  async allowed(
    s: AppScope,
    col: AppCollection,
    row: RuleRecord,
    op: RuleOperation,
    caller: RuntimeCaller,
    source?: string,
  ): Promise<boolean> {
    if (!source && this.grant(col, op, caller)) return true;
    const rule = compileRuleToSql(loadRule(source ?? ruleSource(col, op), op, col), col, caller, {
      alias: 'r',
      paramOffset: 8,
    });
    const rows = await s.manager.query<{ allowed: boolean }[]>(
      `SELECT ${rule.sql} AS allowed FROM (SELECT $1::uuid AS "projectId",$2::text AS env,$3::uuid AS id,$4::jsonb AS data,$5::integer AS stock,$6::timestamptz AS "createdAt",$7::timestamptz AS "updatedAt",$8::uuid AS "createdBy") r`,
      [
        s.projectId,
        s.env,
        row.id,
        JSON.stringify(row.data),
        row.stock,
        row.createdAt,
        row.updatedAt,
        row.createdBy ?? null,
        ...rule.params,
      ],
    );
    return rows[0]?.allowed === true;
  }
  async serialize(
    s: AppScope,
    col: AppCollection,
    row: AppRecordEntity,
    caller: RuntimeCaller,
    operation: RuleOperation = 'view',
  ): Promise<{ id: string } & Record<string, unknown>> {
    if (!(await this.allowed(s, col, row, operation, caller))) return { id: row.id };
    // J1: the built-in fields the generated types promise. Who added a record only where signed-in people alone read.
    const result: { id: string } & Record<string, unknown> = {
      id: row.id,
      createdAt: isoTime(row.createdAt),
      updatedAt: isoTime(row.updatedAt),
      ...(exposesCreatedBy(col) || (openCollections.has(col) && col.kind === 'user-data')
        ? { createdBy: row.createdBy ?? null }
        : {}),
    };
    for (const [name, field] of Object.entries(col.fields)) {
      if (field.hidden) continue;
      if (isPrivateField(field) && (!caller.auth || !field.read)) continue;
      if (field.read && !(await this.allowed(s, col, row, 'view', caller, field.read))) continue;
      result[name] = field.type === 'stock' ? row.stock : (row.data[name] ?? null);
    }
    return result;
  }
  async queryIn(
    s: AppScope,
    site: RuntimeSite,
    name: string,
    query: AppQuery,
    caller: RuntimeCaller,
    /** An action's query step: the rows it read, kept to limit the action's result. */
    reads?: ActionReads,
  ): Promise<AppQueryResult> {
    const col = this.collection(site, name);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const offset = Math.max(0, Math.min(100_000, query.offset ?? 0));
    const qb = s.records
      .createQueryBuilder('r')
      .where(
        'r."projectId"=:project AND r.env=:env AND r.collection=:name AND r."deletedAt" IS NULL',
        { project: s.projectId, env: s.env, name },
      );
    // TypeORM numeric bindings and named bindings must not be mixed; bind compiled placeholders by name.
    if (!this.grant(col, 'list', caller)) {
      const rule = compileRuleToSql(loadRule(ruleSource(col, 'list'), 'list', col), col, caller, {
        alias: 'r',
      });
      const sql = rule.sql.replace(/\$(\d+)/g, (_, n: string) => `:rule${n}`);
      qb.andWhere(sql, Object.fromEntries(rule.params.map((v, i) => [`rule${i + 1}`, v])));
    }
    for (const [field, value] of Object.entries(query.where ?? {})) {
      // J1: `where: { createdBy: user.id }` lists what this visitor added (the built-in column).
      const builtIn = (field === 'id' || field === 'createdBy') && !col.fields[field];
      if (
        !builtIn &&
        (!col.fields[field] || isPrivateField(col.fields[field]) || col.fields[field].read)
      )
        throw new BadRequestException('Cannot filter on this field');
      const key = `filter${Object.keys(qb.getParameters()).length}`;
      qb.andWhere(
        builtIn
          ? `r.${field === 'id' ? 'id' : '"createdBy"'}::text IS NOT DISTINCT FROM :${key}`
          : `(r.data ->> :${key}field) IS NOT DISTINCT FROM :${key}`,
        { [key]: value === null ? null : String(value), [`${key}field`]: field },
      );
    }
    const sort = query.sort ?? 'createdAt';
    const desc = sort.startsWith('-');
    const field = desc ? sort.slice(1) : sort;
    if (['createdAt', 'updatedAt', 'id'].includes(field))
      qb.orderBy(`r.${field}`, desc ? 'DESC' : 'ASC');
    else if (col.fields[field] && !isPrivateField(col.fields[field]) && !col.fields[field].read)
      qb.orderBy(`r.data ->> :sortField`, desc ? 'DESC' : 'ASC').setParameter('sortField', field);
    else throw new BadRequestException('Invalid sort field');
    qb.addOrderBy('r.id', 'ASC')
      .skip(offset)
      .take(limit + 1);
    const rows = await qb.getMany();
    for (const row of reads ? rows.slice(0, limit) : []) reads!.set(row.id, { col, row });
    return {
      records: await Promise.all(
        rows.slice(0, limit).map((r) => this.serialize(s, col, r, caller, 'list')),
      ),
      hasMore: rows.length > limit,
    };
  }
  query(site: RuntimeSite, name: string, query: AppQuery, caller: RuntimeCaller) {
    return this.db.withAppScope(site.projectId, site.env, (s) =>
      this.queryIn(s, site, name, query, caller),
    );
  }
  async getIn(
    s: AppScope,
    site: RuntimeSite,
    name: string,
    id: string,
    caller: RuntimeCaller,
  ): Promise<AppRecordEntity> {
    const col = this.collection(site, name);
    const row = await s.records.findOne({
      where: { ...s.where, collection: name, id, deletedAt: IsNull() },
    });
    if (!row || !(await this.allowed(s, col, row, 'view', caller)))
      throw new NotFoundException('Record not found');
    return row;
  }
  async mutateIn(
    s: AppScope,
    site: RuntimeSite,
    name: string,
    op: 'create' | 'update' | 'delete',
    input: Record<string, unknown>,
    id: string | undefined,
    caller: RuntimeCaller,
  ) {
    const col = this.collection(site, name);
    if (op !== 'create' && (typeof id !== 'string' || !UUID.test(id)))
      throw new BadRequestException('A record id is required');
    if (col.kind !== 'user-data' || !caller.auth)
      throw new ForbiddenException('Visitor writes require an authenticated user-data collection');
    const old =
      op === 'create'
        ? null
        : await s.records.findOne({
            where: { ...s.where, collection: name, id, deletedAt: IsNull() },
            lock: { mode: 'pessimistic_write' },
          });
    if (op !== 'create' && !old) throw new NotFoundException('Record not found');
    if (JSON.stringify(input).length > 32_000)
      throw new BadRequestException('Record input is too large');
    const checked = checkRecordInput(col, input, { partial: op !== 'create' });
    if (checked.problems.length)
      throw new BadRequestException(checked.problems.map((p) => p.message).join('; '));
    const row =
      old ??
      s.records.create({
        ...s.where,
        collection: name,
        id: uuidv7(),
        data: {},
        stock: null,
        createdBy: caller.auth.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    const incoming = { ...row.data, ...checked.values.data };
    const actor = { ...caller, data: incoming };
    if (
      !(await this.allowed(
        s,
        col,
        op === 'create'
          ? {
              id: row.id,
              data: incoming,
              stock: row.stock,
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
              createdBy: row.createdBy,
            }
          : row,
        op,
        actor,
      ))
    )
      throw new ForbiddenException('Operation not permitted');
    for (const key of Object.keys(input)) {
      const field = col.fields[key];
      if (!field && BUILT_IN.has(key)) continue;
      if (
        !field ||
        field.readonly ||
        field.hidden ||
        (field.write && !(await this.allowed(s, col, row, 'update', actor, field.write)))
      )
        throw new ForbiddenException(`Cannot write ${key}`);
    }
    for (const [field, def] of Object.entries(col.fields)) {
      if (def.type !== 'relation') continue;
      const ids = Array.isArray(incoming[field])
        ? (incoming[field] as string[])
        : [incoming[field]];
      for (const related of ids)
        if (related) {
          // Said in the field's terms ("suggestedBy must be the id of one of the members"): the page's error, the
          // owner and the build's interaction probe all read it, and "Record not found" named neither.
          const linkProblem = () =>
            new BadRequestException(
              `${field} must be the id of one of the ${(site.definition.schema?.collections[def.to]?.label ?? def.to).toLowerCase()} ("${def.to}"), and it was sent one that isn't (or that this person can't see)`,
            );
          if (typeof related !== 'string' || !UUID.test(related)) throw linkProblem();
          // The owner's content is one set, read from live in the preview too (a preview booking of a live
          // service, a rating of a sample cat): the link is checked where the record is.
          try {
            if ((await this.readEnv(site, def.to)) !== s.env) {
              await this.db.withAppScope(site.projectId, 'live', (live) =>
                this.getIn(live, { ...site, env: 'live' }, def.to, related, caller),
              );
            } else {
              await this.getIn(s, site, def.to, related, caller);
            }
          } catch (error) {
            if (error instanceof NotFoundException) throw linkProblem();
            throw error;
          }
        }
    }
    // OFFER-PLAN OF6.2: only a limit the AI set on purpose; busy collections otherwise run up to the project's ceiling.
    if (
      op === 'create' &&
      col.limit !== undefined &&
      (await s.records.count({ where: { ...s.where, collection: name, deletedAt: IsNull() } })) >=
        col.limit
    )
      throw new ConflictException('Collection limit reached');
    if (op === 'create') await assertRecordRoom(s);
    const constraints = [
      ...(col.unique ?? []),
      ...Object.entries(col.fields)
        .filter(([, f]) => 'unique' in f && f.unique)
        .map(([fieldName]) => [fieldName]),
    ];
    // A transaction-scoped project lock serializes writes, including actions and uniqueness checks.
    for (const fields of constraints) {
      if (op === 'delete' || fields.some((f) => incoming[f] === null || incoming[f] === undefined))
        continue;
      const duplicate =
        (
          await s.manager.query(
            `SELECT id FROM app_records WHERE "projectId"=$1 AND env=$2 AND collection=$3 AND "deletedAt" IS NULL AND id<>$4 AND data @> $5::jsonb LIMIT 1`,
            [
              s.projectId,
              s.env,
              name,
              row.id,
              JSON.stringify(Object.fromEntries(fields.map((f) => [f, incoming[f]]))),
            ],
          )
        ).length > 0;
      if (duplicate) throw new ConflictException(`Duplicate ${fields.join(', ')}`);
    }
    if (op === 'delete') row.deletedAt = new Date();
    else {
      row.data = incoming;
      row.stock = checked.values.stock ?? row.stock;
    }
    await s.records.save(row);
    await appendRecordEvent(s, name, op, row);
    return this.serialize(s, col, row, caller);
  }
  async transaction<T>(site: RuntimeSite, fn: (s: AppScope) => Promise<T>): Promise<T> {
    // OF6.1: read before the lock (the plan comes from another connection), checked by `assertRecordRoom`.
    const recordCeiling =
      site.env === 'live' ? (await this.allowances.ceilings(site.projectId)).records : undefined;
    // UP0.2: the preview's pool follows the owner's plan, read before the lock like the ceiling.
    const allowance =
      site.env === 'preview'
        ? await this.allowances.allowance(site.projectId, 'preview')
        : undefined;
    const result = await this.db.withAppScope(site.projectId, site.env, async (s) => {
      await s.manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
        `${site.projectId}:${site.env}`,
      ]);
      s.recordCeiling = recordCeiling;
      s.allowance = allowance;
      return fn(s);
    });
    await this.redis
      .publish(`app-events:${site.projectId}:${site.env}`, 'changed')
      .catch(() => undefined);
    return result;
  }
  mutate(
    site: RuntimeSite,
    name: string,
    op: 'create' | 'update' | 'delete',
    input: Record<string, unknown>,
    id: string | undefined,
    caller: RuntimeCaller,
  ) {
    return this.transaction(site, (s) => this.mutateIn(s, site, name, op, input, id, caller));
  }

  async action(
    site: RuntimeSite,
    name: string,
    input: Record<string, unknown>,
    idempotencyKey: string,
    caller: RuntimeCaller,
  ) {
    if (JSON.stringify(input).length > 32_000)
      throw new BadRequestException('Action input is too large');
    const action = site.definition.actions?.actions[name];
    if (!action || !caller.auth || !action.roles.includes(caller.auth.role))
      throw new ForbiddenException('Action not available');
    if (!idempotencyKey || idempotencyKey.length > 100)
      throw new BadRequestException('An idempotency key is required');
    if (Object.keys(input).some((k) => !Object.hasOwn(action.input, k)))
      throw new BadRequestException('Unknown action input');
    for (const [key, type] of Object.entries(action.input))
      if (
        type === 'id'
          ? typeof input[key] !== 'string' || !UUID.test(input[key])
          : typeof input[key] !== type
      )
        throw new BadRequestException(`Invalid input: ${key}`);
    return this.transaction(site, async (s) => {
      const key = digest([caller.auth!.id, name, idempotencyKey]);
      const inputHash = digest(input);
      const previous = await stateGet<{ inputHash: string; result: unknown }>(s, 'action', key);
      if (previous) {
        if (previous.inputHash !== inputHash)
          throw new ConflictException('Idempotency key was used with different input');
        return previous.result;
      }
      const scope: Record<string, unknown> = {
        input,
        auth: caller.auth,
        now: new Date().toISOString(),
      };
      const actor = { ...caller, action: name };
      // Whatever an action does, it does through its own declared steps, so its query steps read every record of
      // the collection (a like back from the other person, a booking that clashes, the stock left, the votes cast):
      // apps whose actions read other people's records work without the model granting it. Writes still follow the
      // collection's rules unless its actionAccess names the action, and the result is cut to what the caller may
      // read (`limitActionResult`), so an action can't hand out rows the caller couldn't list.
      const reader: RuntimeCaller = { ...actor, actionRead: true };
      const reads: ActionReads = new Map();
      let calls = 0;
      const run = async (names: string[]) => {
        for (const stepName of names) {
          if (++calls > 100) throw new BadRequestException('Action exceeded 100 steps');
          const step = action.steps[stepName]!;
          const val = expression(step.value, scope);
          let result: unknown = val;
          switch (step.op) {
            case 'assert':
              if (!val) throw new BadRequestException(step.message ?? 'Action precondition failed');
              break;
            case 'set':
              break;
            case 'query':
              result = (
                await this.queryIn(
                  s,
                  site,
                  step.collection!,
                  { where: expression(step.where ?? {}, scope) as AppQuery['where'], limit: 100 },
                  reader,
                  reads,
                )
              ).records;
              break;
            case 'create':
            case 'update':
            case 'delete':
              if (val !== undefined && (!val || typeof val !== 'object' || Array.isArray(val)))
                throw new BadRequestException('Record values must be an object');
              result = await this.mutateIn(
                s,
                site,
                step.collection!,
                step.op,
                (val ?? {}) as Record<string, unknown>,
                expression(step.id, scope) as string | undefined,
                actor,
              );
              break;
            case 'if':
              await run(val ? (step.then ?? []) : (step.otherwise ?? []));
              break;
            case 'each': {
              const outerItem = scope.item;
              if (!Array.isArray(val) || val.length > 50)
                throw new BadRequestException('each requires at most 50 items');
              for (const item of val) {
                scope.item = item;
                await run(step.then ?? []);
              }
              if (outerItem === undefined) delete scope.item;
              else scope.item = outerItem;
              break;
            }
          }
          if (step.as) scope[step.as] = result;
        }
      };
      await run(action.run);
      const result = await this.limitActionResult(
        s,
        expression(action.result, scope) ?? null,
        reads,
        caller,
      );
      if (JSON.stringify(result).length > 100_000)
        throw new BadRequestException('Action result is too large');
      await statePut(
        s,
        'action',
        key,
        { inputHash, result, owner: caller.auth!.id },
        new Date(Date.now() + 24 * 60 * 60_000),
      );
      return result;
    });
  }

  /**
   * An action's result as the caller may see it: a record its query steps read (any object carrying that record's
   * id) is shown as the caller's own read would show it, which is `{ id }` alone when they may not view it. Values
   * the action worked out (a count, a yes or no, a new record's id) pass as they are.
   */
  private async limitActionResult(
    s: AppScope,
    value: unknown,
    reads: ActionReads,
    caller: RuntimeCaller,
    depth = 0,
  ): Promise<unknown> {
    if (reads.size === 0 || depth > 20 || !value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (const item of value)
        items.push(await this.limitActionResult(s, item, reads, caller, depth + 1));
      return items;
    }
    const id = (value as { id?: unknown }).id;
    const read = typeof id === 'string' ? reads.get(id) : undefined;
    if (read) {
      // Read again: a later step may have changed or removed it.
      const row = await s.records.findOne({
        where: {
          ...s.where,
          collection: read.row.collection,
          id: read.row.id,
          deletedAt: IsNull(),
        },
      });
      return row ? this.serialize(s, read.col, row, caller, 'view') : { id: read.row.id };
    }
    const limited: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value))
      limited[key] = await this.limitActionResult(s, item, reads, caller, depth + 1);
    return limited;
  }
}
