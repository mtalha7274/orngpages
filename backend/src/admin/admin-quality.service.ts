import type {
  AdminFeatureDemandRow,
  AdminHostRow,
  AdminQualityReport,
  AdminQualityRow,
  AdminQualityRun,
  AdminUsageQuery,
} from '@repo/shared/admin';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { iso, num, SqlFilter } from './admin-query';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A turn asked to change the site and allowed to finish: not stopped, not waiting on the owner, not a question. */
const CHANGE_RUN = `(r.lane IN ('quick', 'build') AND r.outcome IS NOT NULL
  AND r.outcome NOT IN ('stopped', 'awaiting_approval', 'out_of_credits', 'answered', 'asked'))`;

const p = (fraction: number, expression: string) =>
  `percentile_cont(${fraction}) WITHIN GROUP (ORDER BY ${expression})`;

const FIRST_CHANGE_MS = `EXTRACT(EPOCH FROM (r."firstChangeAt" - r."queuedAt")) * 1000`;

type Row = Record<string, string | number | null>;

const nullable = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

const byKey = (rows: Row[]) => new Map(rows.map((row) => [String(row.key), row]));

function day(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function qualityRow(key: string, runs: Row | undefined, calls: Row | undefined): AdminQualityRow {
  const changeRuns = num(runs?.changeRuns);
  const done = num(runs?.done);
  return {
    key,
    runs: num(runs?.runs),
    changeRuns,
    done,
    partlyDone: num(runs?.partlyDone),
    failed: num(runs?.failed),
    cutOff: num(runs?.cutOff),
    corrected: num(runs?.corrected),
    firstTryRate: changeRuns > 0 ? num(runs?.firstTry) / changeRuns : null,
    firstChangeP50Ms: nullable(runs?.fc50),
    firstChangeP90Ms: nullable(runs?.fc90),
    stepP50Ms: nullable(calls?.ms50),
    stepP90Ms: nullable(calls?.ms90),
    ttftP50Ms: nullable(calls?.tt50),
    ttftP90Ms: nullable(calls?.tt90),
    costPerDoneUsd: done > 0 ? num(runs?.doneCost) / done : null,
    callsPerRun: nullable(runs?.callsPerRun),
  };
}

/**
 * CHAT-BUILDER-PLAN Y1.4–Y1.5 and FOLLOW-THROUGH-PLAN T7.2/T7.4: the chat builder's goal numbers (first-try success,
 * time to first change, cost per finished job, calls per first build), per-call speed by lane and host, and the runs
 * worth a look. Numbers only: owners' messages stay behind the audited chat view.
 */
/** A file tool's calls, how many failed, and the failures by reason. */
function toolResults(rows: Row[]): AdminQualityReport['edits'] {
  const failed = rows.filter((row) => row.code !== 'OK');
  return {
    calls: rows.reduce((sum, row) => sum + num(row.calls), 0),
    failed: failed.reduce((sum, row) => sum + num(row.calls), 0),
    byCode: failed.map((row) => ({ code: String(row.code), calls: num(row.calls) })),
  };
}

@Injectable()
export class AdminQualityService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async report(query: AdminUsageQuery): Promise<AdminQualityReport> {
    const to = query.to ?? day(new Date());
    const from = query.from ?? day(new Date(Date.now() - 6 * DAY_MS));
    const runs = new SqlFilter();
    runs.where(`r."queuedAt" >= ${runs.param(from)}::date`);
    runs.where(`r."queuedAt" < (${runs.param(to)}::date + 1)`);
    const calls = new SqlFilter();
    calls.where(`a."createdAt" >= ${calls.param(from)}::date`);
    calls.where(`a."createdAt" < (${calls.param(to)}::date + 1)`);
    calls.where(`a.ms IS NOT NULL`);
    if (query.userId) {
      runs.where(`r."userId" = ${runs.param(query.userId)}`);
      calls.where(`a."userId" = ${calls.param(query.userId)}`);
    }

    const runStats = (key: string) =>
      this.dataSource.query<Row[]>(
        `SELECT ${key} AS key, COUNT(*) AS runs,
                COUNT(*) FILTER (WHERE ${CHANGE_RUN}) AS "changeRuns",
                COUNT(*) FILTER (WHERE r.outcome = 'done') AS done,
                COUNT(*) FILTER (WHERE r.outcome = 'partly_done') AS "partlyDone",
                COUNT(*) FILTER (WHERE r.outcome = 'failed') AS failed,
                COUNT(*) FILTER (WHERE r.outcome = 'cut_off') AS "cutOff",
                COUNT(*) FILTER (WHERE r."correctedAt" IS NOT NULL) AS corrected,
                COUNT(*) FILTER (WHERE ${CHANGE_RUN} AND r.outcome = 'done' AND r."correctedAt" IS NULL)
                  AS "firstTry",
                ${p(0.5, FIRST_CHANGE_MS)} AS fc50, ${p(0.9, FIRST_CHANGE_MS)} AS fc90,
                COALESCE(SUM(r."costUsd") FILTER (WHERE r.outcome = 'done'), 0) AS "doneCost",
                AVG(r.requests) AS "callsPerRun"
           FROM agent_runs r ${runs.sql} GROUP BY 1 ORDER BY 1`,
        runs.params,
      );
    const callStats = (key: string) =>
      this.dataSource.query<Row[]>(
        `SELECT ${key} AS key, ${p(0.5, 'a.ms')} AS ms50, ${p(0.9, 'a.ms')} AS ms90,
                ${p(0.5, 'a."ttftMs"')} AS tt50, ${p(0.9, 'a."ttftMs"')} AS tt90
           FROM ai_usages a ${calls.sql} GROUP BY 1`,
        calls.params,
      );
    const runList = (where: string, order: string, limit: number) =>
      this.dataSource.query<Row[]>(
        `SELECT r.id, r."sessionId", u.email, r."queuedAt", r.lane, r.outcome, r."correctedAt",
                EXTRACT(EPOCH FROM (r."finishedAt" - r."startedAt")) AS seconds, r."costUsd",
                jsonb_array_length(COALESCE(r."requestItems", '[]'::jsonb)) AS requests
           FROM agent_runs r JOIN users u ON u.id = r."userId"
           ${runs.sql} AND ${where} ORDER BY ${order} LIMIT ${limit}`,
        runs.params,
      );

    const [
      totalRuns,
      laneRuns,
      dayRuns,
      totalCalls,
      laneCalls,
      dayCalls,
      firstBuilds,
      hosts,
      review,
      slowest,
      priciest,
      features,
      edits,
    ] = await Promise.all([
      runStats(`'all'`),
      runStats(`COALESCE(r.lane, 'none')`),
      runStats(`to_char(r."queuedAt", 'YYYY-MM-DD')`),
      callStats(`'all'`),
      callStats(`COALESCE(a.lane, 'none')`),
      callStats(`to_char(a."createdAt", 'YYYY-MM-DD')`),
      this.dataSource.query<Row[]>(
        `SELECT COUNT(*) AS builds, AVG(r.requests) AS calls FROM (
           SELECT DISTINCT ON (r."projectId") r."queuedAt", r.requests, r."userId"
             FROM agent_runs r WHERE r.lane = 'build' ORDER BY r."projectId", r."queuedAt"
         ) r ${runs.sql}`,
        runs.params,
      ),
      this.dataSource.query<Row[]>(
        `SELECT a.host, a.model, COUNT(*) AS calls,
                ${p(0.5, 'a."ttftMs"')} AS tt50, ${p(0.9, 'a."ttftMs"')} AS tt90,
                ${p(0.5, 'a.ms')} AS ms50, ${p(0.9, 'a.ms')} AS ms90,
                COALESCE(SUM(a."costUsd"), 0) AS cost, SUM(a."billedUsd") AS billed
           FROM ai_usages a ${calls.sql} AND a.host IS NOT NULL
          GROUP BY 1, 2 ORDER BY calls DESC LIMIT 30`,
        calls.params,
      ),
      runList(
        `(r.outcome IN ('failed', 'cut_off', 'partly_done') OR r."correctedAt" IS NOT NULL)`,
        'r."queuedAt" DESC',
        50,
      ),
      runList('r."finishedAt" IS NOT NULL', 'seconds DESC', 10),
      runList('TRUE', 'r."costUsd" DESC', 10),
      this.dataSource.query<Row[]>(
        `SELECT f->>'feature' AS feature, f->>'status' AS status, f->>'outcome' AS outcome,
                COUNT(*) AS runs, COUNT(DISTINCT r."userId") AS owners
           FROM agent_runs r CROSS JOIN LATERAL jsonb_array_elements(r."featureIntent") f
           ${runs.sql} AND r."featureIntent" IS NOT NULL
          GROUP BY 1, 2, 3 ORDER BY runs DESC`,
        runs.params,
      ),
      // PRODUCT-REVIEW §2.4 / BQ1.7: every `edit_files` and `write_files` call's result, from the saved replies (a
      // reply's id is its run's).
      this.dataSource.query<Row[]>(
        `SELECT p->>'type' AS tool, COALESCE(p->'output'->'error'->>'code', 'OK') AS code, COUNT(*) AS calls
           FROM agent_runs r
           JOIN agent_messages m ON m.id = r.id::text AND m.role = 'assistant'
           CROSS JOIN LATERAL jsonb_array_elements(m.parts) p
           ${runs.sql} AND p->>'type' IN ('tool-edit_files', 'tool-write_files')
            AND p->>'state' = 'output-available'
          GROUP BY 1, 2 ORDER BY calls DESC`,
        runs.params,
      ),
    ]);

    const laneCallsByKey = byKey(laneCalls);
    const dayCallsByKey = byKey(dayCalls);
    const toRun =
      (why: AdminQualityRun['why'] | null) =>
      (row: Row): AdminQualityRun => ({
        id: String(row.id),
        sessionId: String(row.sessionId),
        email: String(row.email),
        queuedAt: iso(row.queuedAt as string)!,
        lane: row.lane === null ? null : String(row.lane),
        outcome: row.outcome === null ? null : String(row.outcome),
        corrected: row.correctedAt !== null,
        seconds: nullable(row.seconds),
        costUsd: num(row.costUsd),
        requests: num(row.requests),
        why:
          why ?? (row.correctedAt !== null ? 'corrected' : (row.outcome as AdminQualityRun['why'])),
      });

    return {
      from,
      to,
      totals: qualityRow('all', totalRuns[0], totalCalls[0]),
      // A run's lane is where it ended; calls keep the lane they ran in (intake, then build), so both lists count.
      byLane: [
        ...new Set([...laneRuns.map((row) => String(row.key)), ...laneCallsByKey.keys()]),
      ].map((lane) =>
        qualityRow(
          lane,
          laneRuns.find((row) => String(row.key) === lane),
          laneCallsByKey.get(lane),
        ),
      ),
      byDay: dayRuns.map((row) =>
        qualityRow(String(row.key), row, dayCallsByKey.get(String(row.key))),
      ),
      firstBuildCalls: nullable(firstBuilds[0]?.calls),
      firstBuilds: num(firstBuilds[0]?.builds),
      edits: toolResults(edits.filter((row) => row.tool === 'tool-edit_files')),
      writes: toolResults(edits.filter((row) => row.tool === 'tool-write_files')),
      features: features.map((row): AdminFeatureDemandRow => ({
        feature: String(row.feature),
        status: String(row.status),
        outcome: String(row.outcome),
        runs: num(row.runs),
        owners: num(row.owners),
      })),
      hosts: hosts.map((row): AdminHostRow => ({
        host: String(row.host),
        model: String(row.model),
        calls: num(row.calls),
        ttftP50Ms: nullable(row.tt50),
        ttftP90Ms: nullable(row.tt90),
        stepP50Ms: nullable(row.ms50),
        stepP90Ms: nullable(row.ms90),
        costUsd: num(row.cost),
        billedUsd: nullable(row.billed),
      })),
      review: review.map(toRun(null)),
      slowest: slowest.map(toRun('slowest')),
      priciest: priciest.map(toRun('priciest')),
    };
  }
}
