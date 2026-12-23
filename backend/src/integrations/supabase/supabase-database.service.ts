import { createHash } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  SUPABASE_MIGRATIONS_DIR,
  SUPABASE_TYPES_PATH,
  type TableAccess,
} from '@repo/shared/backend';
import type { FileEdit } from '../../code/code-store.service';
import { type BackendChangeEntity, ProjectEntity } from '../../database/entities';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { LogWriter } from '../../project-log/project-log.service';
import {
  type Catalog,
  CATALOG_SQL,
  type CatalogProblem,
  catalogProblems,
  fingerprint,
  fullRightsFunctions,
  openTables,
  parseCatalog,
  tableAccess,
  writingFunctions,
} from './gate/catalog';
import { ANY_BUCKET, type ChangeCheck, checkDatabaseChange, type Risk } from './gate/check-change';
import { openTablesFrom, withOpenTablesCheck } from './gate/open-tables-check';
import { openedByDrops, openedByGrants, opensMore } from './gate/opens-more';
import { parseSql } from './gate/sql-ast';
import { describeSupabaseError, type SupabaseApi, SupabaseApiError } from './supabase-api';
import {
  ChangeFailed,
  ChangeRefused,
  type ChangeRunner,
  type ReadyBackend,
  SupabaseChangesService,
} from './supabase-changes.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseSiteFilesService } from './supabase-site-files.service';

export interface NewDatabaseChange {
  name: string;
  summary: string;
  sql: string;
  rollback: string | null;
}

export interface DatabaseChangeResult {
  change: BackendChangeEntity;
  /** After it ran: who can see what in the tables it touched. */
  access: TableAccess[];
  problems: CatalogProblem[];
}

/** Above this, Postgres' own estimate is said instead of counting. */
const COUNT_UP_TO = 500_000;
const COUNTED_TABLES = 20;

const quoted = (full: string) =>
  full
    .split('.')
    .map((part) => `"${part.replaceAll('"', '""')}"`)
    .join('.');

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** How much is in a table: a count, or Postgres' own estimate. Null: we couldn't tell. */
type Rows = { rows: number; about: boolean } | null;

const said = (count: Rows | undefined) =>
  !count
    ? ''
    : count.rows === 0
      ? 'It’s empty now.'
      : `It has ${count.about ? 'about ' : ''}${count.rows.toLocaleString('en')} ${count.rows === 1 ? 'row' : 'rows'} now.`;

/** What the owner reads about a change, and whether they are asked before it runs. */
interface Stake {
  asks: boolean;
  risks: string[];
  tables: string[];
}

/**
 * EXTERNAL-BACKEND-PLAN EB4.2: changes to an owner's tables. Checked, then run (or shown to the owner first) as one of
 * Supabase's own migrations with our check at its end, then kept in the project as `supabase/migrations/*.sql` with
 * the tables' types. The SQL that runs is the SQL that was checked, to the letter.
 */
@Injectable()
export class SupabaseDatabaseService implements ChangeRunner, OnModuleInit {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly changes: SupabaseChangesService,
    private readonly connections: SupabaseConnectionsService,
    private readonly siteFiles: SupabaseSiteFilesService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  onModuleInit(): void {
    this.changes.register('migration', this);
  }

  async catalog(api: SupabaseApi, ref: string): Promise<Catalog> {
    return parseCatalog(await api.read(ref, CATALOG_SQL));
  }

  async change(
    project: ProjectEntity,
    input: NewDatabaseChange,
    writer: LogWriter,
  ): Promise<DatabaseChangeResult> {
    const backend = await this.changes.ready(project.id);
    const { catalog, asks, risks, tables } = await this.connections.use(
      backend.connectionId,
      async (api) => {
        const now = await this.catalog(api, backend.ref);
        const check = await checkDatabaseChange(input.sql, {
          writingFunctions: writingFunctions(now),
          fullRightsFunctions: fullRightsFunctions(now),
        });
        if (check.refusals.length > 0) throw new ChangeRefused(check.refusals.join('\n\n'));
        if (input.rollback) {
          const parsed = await parseSql(input.rollback);
          if (!parsed.ok)
            throw new ChangeRefused(`The reversing SQL isn't valid: ${parsed.message}.`);
        }
        return { catalog: now, ...(await this.atStake(api, backend.ref, now, check)) };
      },
    );
    const change = await this.changes.submit(
      project,
      backend,
      {
        kind: 'migration',
        name: input.name,
        summary: input.summary,
        sha256: createHash('sha256').update(input.sql).digest('hex'),
        risks,
        asks,
        sql: input.sql,
        rollback: input.rollback,
        payload: { tables, fingerprint: fingerprint(catalog, tables) },
        repeat: 'once',
      },
      writer,
    );
    if (change.status !== 'applied') return { change, access: [], problems: [] };
    return { change, ...(await this.after(backend, catalog)) };
  }

  /** What changed in who can see what, and what's wrong now. Its failure says nothing about the change. */
  private async after(
    backend: ReadyBackend,
    before: Catalog,
  ): Promise<{ access: TableAccess[]; problems: CatalogProblem[] }> {
    try {
      const now = await this.connections.use(backend.connectionId, (api) =>
        this.catalog(api, backend.ref),
      );
      const [old, access] = await Promise.all([tableAccess(before), tableAccess(now)]);
      const known = new Set(old.map((row) => JSON.stringify(row)));
      return {
        access: access.filter((row) => !known.has(JSON.stringify(row))),
        problems: await catalogProblems(now),
      };
    } catch (error) {
      this.logger.warn(`supabase.after_change_failed ${describeSupabaseError(error)}`);
      return { access: [], problems: [] };
    }
  }

  /**
   * EB6.11: the owner is asked only when something that's already there could be lost or opened to everyone: rows in a
   * table, files in a bucket. An empty table, a new one, or one already as open runs at once, and is noted.
   */
  private async atStake(
    api: SupabaseApi,
    ref: string,
    catalog: Catalog,
    check: ChangeCheck,
  ): Promise<Stake> {
    const access = await tableAccess(catalog);
    const all = [
      ...check.risks,
      ...(await openedByGrants(catalog, access, check.grants)),
      ...openedByDrops(catalog, check.droppedPolicies),
    ];
    // Kept in one order: what they decide first.
    const asked: Risk[] = [];
    const noted: Risk[] = [];
    const counts = new Map<string, Rows>();
    for (const risk of all) {
      const threatens =
        risk.kind === 'data-loss' || (risk.kind === 'open' && opensMore(catalog, access, risk));
      if (risk.table && threatens && !counts.has(risk.table)) {
        // eslint-disable-next-line no-await-in-loop -- a few tables, one after the other
        counts.set(risk.table, await this.inTable(api, ref, catalog, check, counts.size, risk));
      }
      const asks =
        threatens &&
        (risk.table
          ? counts.get(risk.table)?.rows !== 0
          : risk.bucket
            ? // eslint-disable-next-line no-await-in-loop -- one or two buckets
              await this.holdsFiles(api, ref, risk.bucket)
            : // eslint-disable-next-line no-await-in-loop -- a function that runs, once or twice
              await this.holdsRows(api, ref, catalog));
      (asks ? asked : noted).push(risk);
    }
    return {
      asks: asked.length > 0,
      risks: [
        ...new Set(
          [...asked, ...noted].map((risk) => {
            const count = risk.table ? said(counts.get(risk.table)) : '';
            return count ? `${risk.message} ${count}` : risk.message;
          }),
        ),
      ],
      tables: asked.flatMap((risk) => risk.table ?? []),
    };
  }

  private async inTable(
    api: SupabaseApi,
    ref: string,
    catalog: Catalog,
    check: ChangeCheck,
    counted: number,
    risk: Risk,
  ): Promise<Rows> {
    // A renamed table's rows are behind another name by the time the change gets there.
    if (check.renames || counted >= COUNTED_TABLES) return null;
    const found = catalog.tables.find((row) => `${row.schema}.${row.name}` === risk.table);
    // This change makes it, or it isn't there.
    if (!found) return { rows: 0, about: false };
    if (found.rows > COUNT_UP_TO) return { rows: found.rows, about: true };
    const name = quoted(risk.table!);
    try {
      const [row] = await api.read(
        ref,
        `select count(*)::int as rows, row_security_active(${literal(name)}) as hidden from ${name}`,
      );
      // Rows hidden from us aren't rows that aren't there.
      if (typeof row?.rows === 'number' && row.hidden !== true) {
        return { rows: row.rows, about: false };
      }
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'revoked') throw error;
    }
    return found.rows > 0 ? { rows: found.rows, about: true } : null;
  }

  /** Whether the app has saved anything yet, for a change that could reach any of its tables. */
  private async holdsRows(api: SupabaseApi, ref: string, catalog: Catalog): Promise<boolean> {
    const tables = catalog.tables.filter((row) => row.kind === 'table' && !row.extension);
    if (tables.length === 0) return false;
    if (tables.some((row) => row.rows > 0)) return true;
    const names = tables.map((row) => quoted(`${row.schema}.${row.name}`));
    try {
      const [row] = await api.read(
        ref,
        `select ${names.map((name) => `exists (select 1 from ${name}) or row_security_active(${literal(name)})`).join(' or ')} as rows`,
      );
      return row?.rows !== false;
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'revoked') throw error;
      return true;
    }
  }

  private async holdsFiles(api: SupabaseApi, ref: string, bucket: string): Promise<boolean> {
    const which = bucket === ANY_BUCKET ? '' : ` where bucket_id = ${literal(bucket)}`;
    try {
      const [row] = await api.read(
        ref,
        `select exists (select 1 from storage.objects${which}) as files, row_security_active('storage.objects') as hidden`,
      );
      return row?.files !== false || row.hidden === true;
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'revoked') throw error;
      return true;
    }
  }

  // --- Running it ------------------------------------------------------------------------------------------------------

  async run(change: BackendChangeEntity, backend: ReadyBackend, api: SupabaseApi): Promise<void> {
    const sql = change.sql!;
    const catalog = await this.catalog(api, backend.ref);
    const { tables, fingerprint: seen } = change.payload as {
      tables: string[];
      fingerprint: string;
    };
    if (change.decidedAt && fingerprint(catalog, tables) !== seen) {
      throw new ChangeFailed(
        'The database changed since you were asked, so this wasn’t run. Your AI can ask again.',
        true,
      );
    }
    const check = await checkDatabaseChange(sql, {
      writingFunctions: writingFunctions(catalog),
      fullRightsFunctions: fullRightsFunctions(catalog),
    });
    if (check.refusals.length > 0) throw new ChangeFailed(check.refusals.join('\n\n'), true);
    // Before the first change there's no history, and asking for it leaves an error in the owner's database log.
    const last =
      catalog.history === false
        ? undefined
        : (await api.migrations(backend.ref))
            .map((row) => row.version)
            .toSorted()
            .at(-1);
    await this.changes.note(change, { after: last ?? '' });
    const request = {
      query: withOpenTablesCheck(sql, openTables(catalog)),
      name: change.name,
      ...(change.rollback ? { rollback: change.rollback } : {}),
      // Names its one entry in Supabase's history. It doesn't stop the SQL running again (EB1.2, 2026-12-22).
      idempotencyKey: change.id,
    };
    try {
      await api.migrate(backend.ref, request);
    } catch (error) {
      // A lost answer is never sent again: Supabase would run it twice. Its history says whether it ran; if it
      // doesn't yet, the job asks again later.
      if (error instanceof SupabaseApiError && error.kind === 'uncertain') {
        if (await this.ran(change, backend, api).catch(() => false)) return;
        throw error;
      }
      const open = error instanceof SupabaseApiError ? openTablesFrom(error.message) : null;
      if (open) {
        throw new ChangeFailed(
          `It would have left ${open} open to everyone, so nothing was changed. Every table and view visitors can reach needs row level security (or security_invoker for a view).`,
        );
      }
      if (error instanceof SupabaseApiError && error.kind === 'refused') {
        throw new ChangeFailed(`Postgres refused it, so nothing was changed. ${error.message}`);
      }
      throw error;
    }
  }

  async ran(
    change: BackendChangeEntity,
    backend: ReadyBackend,
    api: SupabaseApi,
  ): Promise<boolean> {
    return (await this.versionOf(change, backend, api)) !== null;
  }

  /** The version Supabase gave it: the newest of this name since it was sent. */
  private async versionOf(
    change: BackendChangeEntity,
    backend: ReadyBackend,
    api: SupabaseApi,
  ): Promise<string | null> {
    const { after } = change.payload as { after?: string };
    // Never sent.
    if (after === undefined) return null;
    const found = (await api.migrations(backend.ref))
      .filter((row) => row.name === change.name && row.version > after)
      .map((row) => row.version)
      .toSorted()
      .at(-1);
    return found ?? null;
  }

  async save(
    change: BackendChangeEntity,
    backend: ReadyBackend,
    api: SupabaseApi,
  ): Promise<boolean> {
    const project = await this.projects.findOne({
      where: { id: change.projectId },
      select: { id: true, userId: true },
    });
    if (!project) return true;
    const version =
      (await this.versionOf(change, backend, api)) ??
      (change.appliedAt ?? new Date()).toISOString().replaceAll(/\D/g, '').slice(0, 14);
    const migration: FileEdit = {
      kind: 'write',
      path: migrationPath(version, change.name),
      content: `${change.sql!.trim()}\n`,
    };
    const types = await this.siteFiles.types(api, backend.ref);
    const summary = `Database: ${change.name.replaceAll('_', ' ')}`;
    if (types === null) return this.siteFiles.save(project, [migration], summary);
    const both: FileEdit[] = [
      migration,
      { kind: 'write', path: SUPABASE_TYPES_PATH, content: types },
    ];
    // Pages that use what's gone don't build with the new types; the change is kept, and its AI fixes them.
    return (
      (await this.siteFiles.save(project, both, summary)) ||
      (await this.siteFiles.save(project, [migration], summary))
    );
  }
}

export function migrationPath(version: string, name: string): string {
  const time = version.replaceAll(/\D/g, '').padEnd(14, '0').slice(0, 14);
  return `${SUPABASE_MIGRATIONS_DIR}${time}_${name}.sql`;
}
