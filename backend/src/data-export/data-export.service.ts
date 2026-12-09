import type { DataExportItem, DataExportListDto } from '@repo/shared';
import type { AppSchema, CapabilityId } from '@repo/shared/app';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';
import { AppDbService } from '../apps/app-db.service';
import { AppRecordsService, toOwnerRecord } from '../apps/app-records.service';
import { StoreOwnerService } from '../apps/store/store-owner.service';
import { ContactEntity, type ProjectEntity, ProjectLogEntryEntity } from '../database/entities';
import { type ExportedUser, exportedUser, fileSlug, MAX_EXPORT_ROWS } from './data-export.format';

/**
 * CODE-EXPORT-PLAN CE6.1: one place that knows what a project's data is (leads, store orders, database collections,
 * app accounts), how much of each there is, and how to read all of it. App tables only through `withAppScope`, live
 * data only (the preview's test data isn't the owner's).
 */
@Injectable()
export class DataExportService {
  constructor(
    @InjectRepository(ContactEntity) private readonly contacts: Repository<ContactEntity>,
    @InjectRepository(ProjectLogEntryEntity)
    private readonly logEntries: Repository<ProjectLogEntryEntity>,
    private readonly appDb: AppDbService,
    private readonly records: AppRecordsService,
    private readonly store: StoreOwnerService,
  ) {}

  private has(project: ProjectEntity, capability: CapabilityId): boolean {
    return (project.capabilities ?? []).includes(capability);
  }

  async list(project: ProjectEntity): Promise<DataExportListDto> {
    const base = `/projects/${project.id}/data-export`;
    const items: DataExportItem[] = [];
    const slug = fileSlug(project.name);

    if (this.has(project, 'leads')) {
      const count = await this.contacts.count({
        where: { projectId: project.id, spamAt: IsNull() },
      });
      items.push({
        id: 'leads',
        kind: 'leads',
        label: 'Leads',
        count,
        downloads: (['csv', 'json'] as const).map((format) => ({
          format,
          path: `${base}/leads/${format}`,
          filename: `${slug}-leads.${format}`,
        })),
      });
    }

    const withCollections = this.has(project, 'database') || this.has(project, 'store');
    const schema = withCollections ? await this.records.schema(project.id) : null;
    const counts = await this.appDb.withAppScope(project.id, 'live', async (scope) => {
      const [orders] = this.has(project, 'store')
        ? await scope.manager.query<{ n: number }[]>(
            `SELECT count(*)::int AS n FROM app_orders
              WHERE "projectId" = $1 AND env = $2 AND "confirmedAt" IS NOT NULL`,
            [scope.projectId, scope.env],
          )
        : [];
      const [users] = this.has(project, 'users')
        ? await scope.manager.query<{ n: number }[]>(
            `SELECT count(*)::int AS n FROM app_runtime_state
              WHERE "projectId" = $1 AND env = $2 AND kind = 'user'
                AND ("expiresAt" IS NULL OR "expiresAt" > now())`,
            [scope.projectId, scope.env],
          )
        : [];
      const names = Object.keys(schema?.collections ?? {});
      const rows = names.length
        ? await scope.manager.query<{ collection: string; n: number }[]>(
            `SELECT collection, count(*)::int AS n FROM app_records
              WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL AND collection = ANY($3)
              GROUP BY collection`,
            [scope.projectId, scope.env, names],
          )
        : [];
      return {
        orders: orders?.n ?? 0,
        users: users?.n ?? 0,
        collections: new Map(rows.map((row) => [row.collection, row.n])),
      };
    });

    if (this.has(project, 'store')) {
      items.push({
        id: 'orders',
        kind: 'orders',
        label: 'Orders',
        count: counts.orders,
        downloads: [{ format: 'csv', path: `${base}/orders/csv`, filename: `${slug}-orders.csv` }],
      });
    }
    for (const [name, collection] of Object.entries(schema?.collections ?? {})) {
      items.push({
        id: `collection:${name}`,
        kind: 'collection',
        label: collection.label,
        count: counts.collections.get(name) ?? 0,
        downloads: (['csv', 'json'] as const).map((format) => ({
          format,
          path: `${base}/collection/${name}/${format}`,
          filename: `${slug}-${fileSlug(name)}.${format}`,
        })),
      });
    }
    if (this.has(project, 'users')) {
      items.push({
        id: 'users',
        kind: 'users',
        label: 'Users',
        count: counts.users,
        downloads: (['csv', 'json'] as const).map((format) => ({
          format,
          path: `${base}/users/${format}`,
          filename: `${slug}-users.${format}`,
        })),
      });
    }
    // MCP-FIRST-PLAN MF4.7: the shared log with the owner's AI, from its own (audited) download.
    items.push({
      id: 'log',
      kind: 'log',
      label: 'Log with your AI',
      count: await this.logEntries.count({ where: { projectId: project.id } }),
      downloads: [
        { format: 'md', path: `/projects/${project.id}/log/download`, filename: `${slug}-log.md` },
      ],
    });
    // Rows with nothing in them stay hidden.
    return { items: items.filter((item) => item.count > 0) };
  }

  /** Every lead (spam left out), oldest first. */
  async leads(projectId: string): Promise<Record<string, unknown>[]> {
    const rows = await this.contacts.find({
      where: { projectId, spamAt: IsNull() },
      order: { createdAt: 'ASC' },
      take: MAX_EXPORT_ROWS,
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      message: row.message,
      // CLONE-IMPORT-PLAN LF3.3: every answer of the latest submission (JSON in the CSV).
      form: row.formKey,
      fields: row.fields ?? [],
      status: row.status,
      source: row.source,
      origin: row.origin,
      notes: row.notes,
      submissions: row.submissionCount,
      createdAt: row.createdAt.toISOString(),
      lastSubmissionAt: row.lastSubmissionAt?.toISOString() ?? null,
    }));
  }

  /** The store's existing orders CSV (DY3.10), live orders. */
  ordersCsv(project: ProjectEntity): Promise<string> {
    return this.store.csv(project, undefined, 'live');
  }

  /** One collection's live records, with the schema's field order for the CSV. */
  async collection(
    projectId: string,
    name: string,
  ): Promise<{ fields: string[]; records: Record<string, unknown>[] }> {
    const schema: AppSchema | null = await this.records.schema(projectId);
    const collection = schema?.collections[name];
    if (!collection) {
      throw new NotFoundException();
    }
    const rows = await this.appDb.withAppScope(projectId, 'live', (scope) =>
      scope.records.find({
        where: { ...scope.where, collection: name, deletedAt: IsNull() },
        order: { createdAt: 'ASC', id: 'ASC' },
        take: MAX_EXPORT_ROWS,
      }),
    );
    return {
      fields: ['id', ...Object.keys(collection.fields)],
      records: rows.map((row) => {
        const { position: _position, ...record } = toOwnerRecord(collection, row);
        return record;
      }),
    };
  }

  /** The app's live accounts, allowlisted fields only (`exportedUser`). */
  async users(projectId: string): Promise<ExportedUser[]> {
    const rows = await this.appDb.withAppScope(projectId, 'live', (scope) =>
      scope.manager.query<{ value: unknown }[]>(
        `SELECT value FROM app_runtime_state
          WHERE "projectId" = $1 AND env = $2 AND kind = 'user'
            AND ("expiresAt" IS NULL OR "expiresAt" > now())
          ORDER BY key LIMIT ${MAX_EXPORT_ROWS}`,
        [scope.projectId, scope.env],
      ),
    );
    return rows
      .map((row) => exportedUser(row.value))
      .filter((user): user is ExportedUser => user !== null)
      .toSorted((a, b) => (a.joinedAt ?? '').localeCompare(b.joinedAt ?? ''));
  }
}
