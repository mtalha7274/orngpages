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
  openTables,
  parseCatalog,
  tableAccess,
  writingFunctions,
} from './gate/catalog';
import { checkDatabaseChange, type Risk } from './gate/check-change';
import { openTablesFrom, withOpenTablesCheck } from './gate/open-tables-check';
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
const COUNTED_TABLES = 5;

const quoted = (full: string) =>
  full
    .split('.')
    .map((part) => `"${part.replaceAll('"', '""')}"`)
    .join('.');

const said = (rows: number, about = '') =>
  rows === 0
    ? 'It’s empty now.'
    : `It has ${about}${rows.toLocaleString('en')} ${rows === 1 ? 'row' : 'rows'} now.`;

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
    const { catalog, risks, tables } = await this.connections.use(
      backend.connectionId,
      async (api) => {
        const now = await this.catalog(api, backend.ref);
        const check = await checkDatabaseChange(input.sql, {
          writingFunctions: writingFunctions(now),
        });
        if (check.refusals.length > 0) throw new ChangeRefused(check.refusals.join('\n\n'));
        if (input.rollback) {
          const parsed = await parseSql(input.rollback);
          if (!parsed.ok)
            throw new ChangeRefused(`The reversing SQL isn't valid: ${parsed.message}.`);
        }
        return {
          catalog: now,
          risks: await this.withCounts(api, backend.ref, now, check.risks),
          tables: check.risks.flatMap((risk) => risk.table ?? []),
        };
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

  /** The owner reads how much is at stake: "It has 214 rows now." */
  private async withCounts(
    api: SupabaseApi,
    ref: string,
    catalog: Catalog,
    risks: Risk[],
  ): Promise<string[]> {
    const tables = [
      ...new Set(risks.flatMap((risk) => (risk.kind === 'data-loss' ? (risk.table ?? []) : []))),
    ].slice(0, COUNTED_TABLES);
    const counts = new Map(
      await Promise.all(
        tables.map(async (table): Promise<[string, string]> => [
          table,
          await this.rows(api, ref, catalog, table),
        ]),
      ),
    );
    return risks.map((risk) => {
      const count = risk.kind === 'data-loss' && risk.table ? counts.get(risk.table) : '';
      return count ? `${risk.message} ${count}` : risk.message;
    });
  }

  private async rows(
    api: SupabaseApi,
    ref: string,
    catalog: Catalog,
    table: string,
  ): Promise<string> {
    const found = catalog.tables.find((row) => `${row.schema}.${row.name}` === table);
    if (!found) return '';
    if (found.rows > COUNT_UP_TO) return said(found.rows, 'about ');
    try {
      const [row] = await api.read(ref, `select count(*)::int as rows from ${quoted(table)}`);
      return typeof row?.rows === 'number' ? said(row.rows) : '';
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'revoked') throw error;
      return found.rows > 0 ? said(found.rows, 'about ') : '';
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
    const check = await checkDatabaseChange(sql, { writingFunctions: writingFunctions(catalog) });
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
