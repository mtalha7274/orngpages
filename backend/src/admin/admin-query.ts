import type { AdminPage, AdminPageQuery } from '@repo/shared/admin';
import type { Response } from 'express';
import type { DataSource } from 'typeorm';
import { csvCell } from '../common/csv';

/** Rows a CSV export returns at most. */
const CSV_LIMIT = 10_000;

/** Builds a parameterised `WHERE` for the admin lists' raw SQL. */
export class SqlFilter {
  readonly params: unknown[] = [];
  private readonly clauses: string[] = [];

  /** Adds a value and returns its placeholder (`$1`, `$2`, ...). */
  param(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  where(clause: string): this {
    this.clauses.push(clause);
    return this;
  }

  /** `true`/`false` query flags: `whenTrue` or its negation; nothing when unset. */
  flag(value: 'true' | 'false' | undefined, whenTrue: string): this {
    if (value === 'true') {
      this.where(whenTrue);
    } else if (value === 'false') {
      this.where(`NOT (${whenTrue})`);
    }
    return this;
  }

  get sql(): string {
    return this.clauses.length > 0 ? `WHERE ${this.clauses.join(' AND ')}` : '';
  }
}

/** `ORDER BY` from a whitelisted sort key (never the raw query string). */
export function orderBy(
  query: Pick<AdminPageQuery, 'sort' | 'dir'>,
  allowed: Record<string, string>,
  fallback: string,
): string {
  const column = (query.sort && allowed[query.sort]) || allowed[fallback]!;
  return `ORDER BY ${column} ${query.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`;
}

/** Runs a paged list: `select` must be a full `SELECT ... FROM ... <where>` without ORDER/LIMIT. CSV exports
 * ignore paging and return up to 10k rows. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- callers name the raw row's shape
export async function pagedQuery<Row, Item>(
  dataSource: DataSource,
  params: {
    select: string;
    count: string;
    filter: SqlFilter;
    order: string;
    query: AdminPageQuery;
    map: (row: Row) => Item;
  },
): Promise<AdminPage<Item>> {
  const csv = params.query.format === 'csv';
  const pageSize = csv ? CSV_LIMIT : params.query.pageSize;
  const page = csv ? 1 : params.query.page;
  const [rows, counted] = await Promise.all([
    dataSource.query<Row[]>(
      `${params.select} ${params.order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params.filter.params,
    ),
    dataSource.query<{ count: string }[]>(params.count, params.filter.params),
  ]);
  return {
    items: rows.map(params.map),
    total: Number(counted[0]?.count ?? 0),
    page,
    pageSize,
  };
}

export function toCsv(items: object[]): string {
  if (items.length === 0) {
    return '';
  }
  const columns = Object.keys(items[0]!);
  const lines = items.map((item) =>
    columns.map((column) => csvCell((item as Record<string, unknown>)[column])).join(','),
  );
  return [columns.join(','), ...lines].join('\n');
}

/** A7: a list answers JSON, or a CSV download when `format=csv`. */
export function sendList<T extends object>(
  res: Response,
  query: Pick<AdminPageQuery, 'format'>,
  page: AdminPage<T>,
  name: string,
): AdminPage<T> | string {
  if (query.format !== 'csv') {
    return page;
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
  );
  return toCsv(page.items);
}

export const iso = (value: Date | string | null | undefined): string | null =>
  value === null || value === undefined ? null : new Date(value).toISOString();

export const num = (value: unknown): number =>
  value === null || value === undefined ? 0 : Number(value);
