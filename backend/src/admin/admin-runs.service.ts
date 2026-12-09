import type { AdminPage, AdminRun, AdminRunsQuery } from '@repo/shared/admin';
import { ACTION_HOLD_USD } from '@repo/shared/plans';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { RunErrorInfo } from '../database/entities';
import { iso, num, orderBy, pagedQuery, SqlFilter } from './admin-query';

interface RunRow {
  id: string;
  userId: string;
  email: string;
  projectId: string;
  projectName: string | null;
  sessionId: string;
  status: string;
  lane: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: string;
  creditAction: string | null;
  credits: number;
  creditStatus: string | null;
  error: RunErrorInfo | null;
  impersonationId: string | null;
  queuedAt: Date;
  finishedAt: Date | null;
  outcome: string | null;
  correctedAt: Date | null;
  requestItems: { title: string; status: string }[] | null;
}

const RUN_SELECT = `
  SELECT r.id, r."userId", u.email, r."projectId", p.name AS "projectName", r."sessionId", r.status, r.lane,
         r.model, r."inputTokens", r."outputTokens", r."cachedTokens", r."costUsd", r."creditAction", r."chargedMicros" AS credits,
         r."creditStatus", r.error, r."impersonationId", r."queuedAt", r."finishedAt", r.outcome,
         r."correctedAt", r."requestItems"
    FROM agent_runs r
    JOIN users u ON u.id = r."userId"
    LEFT JOIN projects p ON p.id = r."projectId"`;

const RUN_FROM = `FROM agent_runs r JOIN users u ON u.id = r."userId"`;

const RUN_SORTS = {
  queuedAt: 'r."queuedAt"',
  costUsd: 'r."costUsd"',
  credits: 'r."chargedMicros"',
  inputTokens: 'r."inputTokens"',
};

/** A run that spent at least 90% of its action's starting hold (PRICING-PLAN P2; no per-job limit since BQ0.4). */
export const NEAR_CEILING_SQL = `r."costUsd" >= CASE r."creditAction"
  WHEN 'quick' THEN ${ACTION_HOLD_USD.quick} WHEN 'section' THEN ${ACTION_HOLD_USD.section}
  WHEN 'redesign' THEN ${ACTION_HOLD_USD.redesign} WHEN 'build' THEN ${ACTION_HOLD_USD.build}
  ELSE ${ACTION_HOLD_USD.ask} END * 0.9`;

function toRun(row: RunRow): AdminRun {
  return {
    id: row.id,
    userId: row.userId,
    email: row.email,
    projectId: row.projectId,
    projectName: row.projectName,
    sessionId: row.sessionId,
    status: row.status,
    lane: row.lane,
    model: row.model,
    inputTokens: num(row.inputTokens),
    outputTokens: num(row.outputTokens),
    cachedTokens: num(row.cachedTokens),
    costUsd: num(row.costUsd),
    creditAction: row.creditAction,
    creditsMicros: num(row.credits),
    creditStatus: row.creditStatus,
    error: row.error ? `${row.error.code}: ${row.error.message}` : null,
    impersonationId: row.impersonationId,
    queuedAt: iso(row.queuedAt)!,
    finishedAt: iso(row.finishedAt),
    outcome: row.outcome,
    corrected: row.correctedAt !== null,
    requests: (row.requestItems ?? []).map((item) => ({ title: item.title, status: item.status })),
  };
}

/** ADMIN-PLAN A2.2/A2.6: agent runs with their tokens, cost and credits. */
@Injectable()
export class AdminRunsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  list(query: AdminRunsQuery): Promise<AdminPage<AdminRun>> {
    const filter = new SqlFilter();
    if (query.q) {
      const like = filter.param(`%${query.q}%`);
      filter.where(`(u.email ILIKE ${like} OR r.id::text = ${filter.param(query.q)})`);
    }
    if (query.userId) {
      filter.where(`r."userId" = ${filter.param(query.userId)}`);
    }
    if (query.projectId) {
      filter.where(`r."projectId" = ${filter.param(query.projectId)}`);
    }
    if (query.status) {
      filter.where(`r.status = ${filter.param(query.status)}`);
    }
    filter.flag(query.failed, `(r.status = 'FAILED' OR r.error IS NOT NULL)`);
    filter.flag(query.nearCeiling, `(r."creditAction" IS NOT NULL AND ${NEAR_CEILING_SQL})`);
    filter.flag(query.impersonated, 'r."impersonationId" IS NOT NULL');
    return pagedQuery<RunRow, AdminRun>(this.dataSource, {
      select: `${RUN_SELECT} ${filter.sql}`,
      count: `SELECT COUNT(*) AS count ${RUN_FROM} ${filter.sql}`,
      filter,
      order: orderBy(query, RUN_SORTS, 'queuedAt'),
      query,
      map: toRun,
    });
  }

  async forSession(sessionId: string): Promise<AdminRun[]> {
    const rows = await this.dataSource.query<RunRow[]>(
      `${RUN_SELECT} WHERE r."sessionId" = $1 ORDER BY r."queuedAt" ASC`,
      [sessionId],
    );
    return rows.map(toRun);
  }
}
