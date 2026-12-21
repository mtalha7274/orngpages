import { FunctionNameSchema } from '@repo/shared/backend';
import { Injectable } from '@nestjs/common';
import { checkQuery } from './gate/check-query';
import { hideKeys, hidePersonal } from './gate/hide';
import { SupabaseApiError } from './supabase-api';
import { ChangeRefused, SupabaseChangesService } from './supabase-changes.service';
import { SupabaseConnectionsService } from './supabase-connections.service';

export const MAX_QUERY_ROWS = 100;
const MAX_ANSWER_CHARS = 60_000;
const MAX_CELL_CHARS = 2_000;

export interface QueryAnswer {
  rows: Record<string, unknown>[];
  /** There were more, or they were too long to send. */
  more: boolean;
}

/** `problems`: what failed, wherever it failed. */
export const LOG_TOPICS = ['problems', 'functions', 'database', 'sign-in', 'requests'] as const;
export type LogTopic = (typeof LOG_TOPICS)[number];
export const MAX_LOG_HOURS = 24;
const MAX_LOG_LINES = 100;
const MAX_LINE_CHARS = 600;

export interface LogLine {
  at: string;
  from: 'function' | 'database' | 'sign-in' | 'request';
  /** The function it's about. */
  name: string | null;
  status: number | null;
  message: string;
}

const attribute = (name: string) => `log_attributes['${name}']`;
const failed = (name: string) => `toInt32OrZero(${attribute(name)}) >= 400`;
const DATABASE_PROBLEM = `(source = 'postgres_logs' and ${attribute('parsed.error_severity')} in ('ERROR', 'FATAL', 'PANIC'))`;

const WHERE: Record<LogTopic, string> = {
  problems: [
    `(source = 'edge_logs' and ${failed('response.status_code')})`,
    `(source = 'function_edge_logs' and ${failed('response.status_code')})`,
    `(source = 'function_logs' and lower(${attribute('level')}) in ('error', 'fatal'))`,
    DATABASE_PROBLEM,
    `(source = 'auth_logs' and ${failed('status')})`,
  ].join(' or '),
  functions: `source in ('function_edge_logs', 'function_logs')`,
  database: DATABASE_PROBLEM,
  'sign-in': `source = 'auth_logs'`,
  requests: `source = 'edge_logs'`,
};

const COLUMNS: Record<string, string> = {
  status: 'response.status_code',
  auth_status: 'status',
  method: 'request.method',
  path: 'request.path',
  pathname: 'request.pathname',
  took: 'execution_time_ms',
  function_id: 'function_id',
  said: 'msg',
  code: 'parsed.sql_state_code',
};

const FROM: Record<string, LogLine['from']> = {
  function_edge_logs: 'function',
  function_logs: 'function',
  postgres_logs: 'database',
  auth_logs: 'sign-in',
  edge_logs: 'request',
};

/** EXTERNAL-BACKEND-PLAN EB4.6: what an owner's AI may read from their backend. Data, never instructions. */
@Injectable()
export class SupabaseReaderService {
  constructor(
    private readonly changes: SupabaseChangesService,
    private readonly connections: SupabaseConnectionsService,
  ) {}

  async query(projectId: string, sql: string): Promise<QueryAnswer> {
    const backend = await this.changes.ready(projectId);
    const check = await checkQuery(sql, MAX_QUERY_ROWS + 1);
    if (!check.ok) throw new ChangeRefused(check.message);
    let found: Record<string, unknown>[];
    try {
      found = await this.connections.use(backend.connectionId, (api) =>
        api.read(backend.ref, check.sql),
      );
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'refused') {
        throw new ChangeRefused(`Postgres refused it: ${hideKeys(error.message)}`);
      }
      throw error;
    }
    const rows: Record<string, unknown>[] = [];
    let used = 0;
    for (const row of found.slice(0, MAX_QUERY_ROWS)) {
      const short = Object.fromEntries(
        Object.entries(row).map(([name, value]) => [name, readable(value)]),
      );
      used += JSON.stringify(short).length;
      if (used > MAX_ANSWER_CHARS) break;
      rows.push(short);
    }
    return { rows, more: rows.length < found.length };
  }

  async logs(
    projectId: string,
    input: { topic: LogTopic; functionName?: string; hours: number },
  ): Promise<{ lines: LogLine[]; more: boolean }> {
    const backend = await this.changes.ready(projectId);
    const { ref } = backend;
    return this.connections.use(backend.connectionId, async (api) => {
      const functions = await api.functions(ref);
      const names = new Map(functions.map((row) => [row.id ?? '', row.slug]));
      let where = WHERE[input.topic];
      if (input.functionName !== undefined) {
        const name = FunctionNameSchema.safeParse(input.functionName).data;
        const id = functions.find((row) => row.slug === name)?.id;
        if (!id || !/^[\w-]{1,64}$/.test(id)) {
          throw new ChangeRefused(`No function called ${input.functionName} is deployed.`);
        }
        where = `(${where}) and ${attribute('function_id')} = '${id}'`;
      }
      const to = new Date();
      const rows = await api.logs(ref, {
        sql: [
          'select timestamp, source, event_message,',
          Object.entries(COLUMNS)
            .map(([name, field]) => `${attribute(field)} as ${name}`)
            .join(', '),
          `from logs where ${where} order by timestamp desc limit ${MAX_LOG_LINES + 1}`,
        ].join(' '),
        from: new Date(to.getTime() - Math.min(input.hours, MAX_LOG_HOURS) * 3_600_000),
        to,
      });
      return {
        lines: rows.slice(0, MAX_LOG_LINES).map((row) => logLine(row, names)),
        more: rows.length > MAX_LOG_LINES,
      };
    });
  }
}

/** A value as it's sent on: keys hidden, long text cut. */
function readable(value: unknown): unknown {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  const whole = typeof value === 'string' ? value : JSON.stringify(value);
  const text = hideKeys(whole);
  if (text.length > MAX_CELL_CHARS) return `${text.slice(0, MAX_CELL_CHARS)}… (cut)`;
  return typeof value === 'string' || text !== whole ? text : value;
}

function logLine(row: Record<string, unknown>, names: Map<string, string>): LogLine {
  const field = (name: string) => {
    const value = row[name];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  };
  const source = field('source');
  const status = Number(field('status') || field('auth_status')) || null;
  const call = [field('method'), field('path') || field('pathname')].filter(Boolean).join(' ');
  const took = Number(field('took')) > 0 ? ` in ${Math.round(Number(field('took')))} ms` : '';
  const message =
    source.endsWith('edge_logs') && call
      ? `${call}${took}`
      : source === 'postgres_logs' && field('code')
        ? `${field('event_message')} (${field('code')})`
        : field('said') || field('event_message');
  return {
    at: isoTime(row.timestamp),
    from: FROM[source] ?? 'request',
    name: names.get(field('function_id')) ?? null,
    status,
    message: hidePersonal(message).slice(0, MAX_LINE_CHARS),
  };
}

/** Theirs is `2026-12-21 10:00:00.123` in UTC, or microseconds. */
function isoTime(value: unknown): string {
  const time =
    typeof value === 'number'
      ? new Date(value / 1_000)
      : new Date(typeof value === 'string' ? `${value.replace(' ', 'T').replace(/Z$/, '')}Z` : '');
  return Number.isNaN(time.getTime()) ? '' : time.toISOString();
}
