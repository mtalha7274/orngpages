import { AI_PROVIDER } from '../ai/providers/active';
import type {
  AdminAuditQuery,
  AdminAuditRow,
  AdminCreditsReportRow,
  AdminMeta,
  AdminPage,
  AdminSystem,
  AdminTokenTotals,
  AdminUsageQuery,
  AdminUsageReport,
} from '@repo/shared/admin';
import { ACTION_HOLD_USD, MICROS_PER_CREDIT } from '@repo/shared/plans';
import { getQueueToken } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { REDIS_CLIENT } from '../redis/redis.module';
import { iso, num, orderBy, pagedQuery, SqlFilter } from './admin-query';
import { EditionInfo, PlanPricing } from '../edition/ports';

export const DAY_MS = 24 * 60 * 60 * 1000;

interface TotalsRow {
  calls: string;
  inputTokens: string;
  outputTokens: string;
  cachedTokens: string;
  costUsd: string;
}

const TOTALS_SQL = `COUNT(*) AS calls, COALESCE(SUM(a."inputTokens"), 0) AS "inputTokens",
  COALESCE(SUM(a."outputTokens"), 0) AS "outputTokens", COALESCE(SUM(a."cachedTokens"), 0) AS "cachedTokens",
  COALESCE(SUM(a."costUsd"), 0) AS "costUsd"`;

function totals(row: TotalsRow | undefined): AdminTokenTotals {
  return {
    calls: num(row?.calls),
    inputTokens: num(row?.inputTokens),
    outputTokens: num(row?.outputTokens),
    cachedTokens: num(row?.cachedTokens),
    costUsd: num(row?.costUsd),
  };
}

async function check(
  name: string,
  run: () => Promise<unknown>,
): Promise<{ name: string; ok: boolean; detail: string | null }> {
  try {
    const detail = await run();
    return { name, ok: true, detail: typeof detail === 'string' ? detail : null };
  } catch (error) {
    return { name, ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

/** A query a report skips: no rows. */
const noRows = <T>(): Promise<T[]> => Promise.resolve([]);

export function day(value: Date | string): string {
  return new Date(value).toISOString().slice(0, 10);
}

/** ADMIN-PLAN A2.1, A2.6: token/cost reports, the audit log and system health (the overview and the credit ledger
 * are the hosted admin's, `cloud/admin/admin-business.service.ts`). */
@Injectable()
export class AdminReportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: AppConfigService,
    private readonly moduleRef: ModuleRef,
    private readonly edition: EditionInfo,
    private readonly pricing: PlanPricing,
  ) {}

  meta(): AdminMeta {
    const { NODE_ENV, APP_URL, API_URL, ROOT_DOMAIN, ADMIN_BASIC_AUTH_USER } =
      this.config.get('core');
    const database = new URL(this.config.get('db').DATABASE_URL);
    const billingMode = this.edition.paymentsMode();
    return {
      appEnv: process.env.APP_ENV === 'prod' ? 'prod' : 'dev',
      nodeEnv: NODE_ENV,
      database: `${database.hostname}${database.port ? `:${database.port}` : ''}${database.pathname}`,
      billingMode,
      appUrl: APP_URL,
      apiUrl: API_URL,
      rootDomain: ROOT_DOMAIN,
      // Bull Board is open in dev, behind its own basic auth elsewhere, and off in production without it.
      bullBoardUrl:
        NODE_ENV === 'production' && !ADMIN_BASIC_AUTH_USER ? null : `${API_URL}/admin/queues`,
    };
  }

  async usage(query: AdminUsageQuery): Promise<AdminUsageReport> {
    const to = query.to ?? day(new Date());
    const from = query.from ?? day(new Date(Date.now() - 29 * DAY_MS));
    const usage = new SqlFilter();
    usage.where(`a."createdAt" >= ${usage.param(from)}::date`);
    usage.where(`a."createdAt" < (${usage.param(to)}::date + 1)`);
    const runs = new SqlFilter();
    runs.where(`r."queuedAt" >= ${runs.param(from)}::date`);
    runs.where(`r."queuedAt" < (${runs.param(to)}::date + 1)`);
    if (query.userId) {
      usage.where(`a."userId" = ${usage.param(query.userId)}`);
      runs.where(`r."userId" = ${runs.param(query.userId)}`);
    }
    const product = query.product;
    if (product === 'pages') {
      usage.where(
        `(a."userId" IS NULL OR a."userId" IN (SELECT id FROM users WHERE product = 'pages'))`,
      );
    } else if (product) {
      usage.where(`a."userId" IN (SELECT id FROM users WHERE product = ${usage.param(product)})`);
    }
    // Agent runs, and the credits they charge, are the builder's: another product's report has none.
    const withRuns = !product || product === 'pages';
    // A literal from a closed list: a param here would join the shared list the other queries were given.
    const planProduct = product === 'bot' ? 'bot' : 'pages';
    const budget = ACTION_HOLD_USD;
    const [total, byDay, byModel, byPurpose, byLane, topUsers, credits, free, drift] =
      await Promise.all([
        this.dataSource.query<TotalsRow[]>(
          `SELECT ${TOTALS_SQL} FROM ai_usages a ${usage.sql}`,
          usage.params,
        ),
        this.dataSource.query<(TotalsRow & { day: Date })[]>(
          `SELECT a."createdAt"::date AS day, ${TOTALS_SQL} FROM ai_usages a ${usage.sql} GROUP BY 1 ORDER BY 1`,
          usage.params,
        ),
        this.dataSource.query<(TotalsRow & { model: string })[]>(
          `SELECT a.model, ${TOTALS_SQL} FROM ai_usages a ${usage.sql} GROUP BY 1 ORDER BY "costUsd" DESC`,
          usage.params,
        ),
        this.dataSource.query<(TotalsRow & { purpose: string })[]>(
          `SELECT a.purpose, ${TOTALS_SQL} FROM ai_usages a ${usage.sql} GROUP BY 1 ORDER BY "costUsd" DESC`,
          usage.params,
        ),
        withRuns
          ? this.dataSource.query<
              { lane: string | null; runs: string; cost: string; credits: string }[]
            >(
              `SELECT r.lane, COUNT(*) AS runs, COALESCE(SUM(r."costUsd"), 0) AS cost,
                COALESCE(SUM(r."chargedMicros") FILTER (WHERE r."creditStatus" = 'charged'), 0) AS credits
           FROM agent_runs r ${runs.sql} GROUP BY 1 ORDER BY cost DESC`,
              runs.params,
            )
          : noRows<{ lane: string | null; runs: string; cost: string; credits: string }>(),
        query.userId
          ? Promise.resolve([])
          : this.dataSource.query<(TotalsRow & { userId: string; email: string })[]>(
              `SELECT a."userId", u.email, ${TOTALS_SQL} FROM ai_usages a JOIN users u ON u.id = a."userId"
              ${usage.sql} GROUP BY 1, 2 ORDER BY "costUsd" DESC LIMIT 20`,
              usage.params,
            ),
        !withRuns
          ? noRows<Record<string, string | null>>()
          : this.dataSource.query<Record<string, string | null>[]>(
              `SELECT r."creditAction" AS action, s.plan AS plan, COUNT(*) AS runs,
                COUNT(*) FILTER (WHERE r."creditStatus" = 'charged') AS charged,
                COALESCE(SUM(r."chargedMicros") FILTER (WHERE r."creditStatus" = 'charged'), 0) AS credits,
                COALESCE(SUM(r."overflowMicros"), 0) AS overflow,
                COALESCE(SUM(r."costUsd"), 0) AS cost,
                COUNT(*) FILTER (WHERE r."costUsd" >= CASE r."creditAction"
                  WHEN 'quick' THEN ${budget.quick} WHEN 'section' THEN ${budget.section}
                  WHEN 'redesign' THEN ${budget.redesign} WHEN 'build' THEN ${budget.build}
                  ELSE ${budget.ask} END * 0.9) AS "atBudget"
           FROM agent_runs r
           LEFT JOIN subscriptions s ON s."userId" = r."userId" AND s.product = 'pages'
           ${runs.sql} AND r."creditAction" IS NOT NULL
          GROUP BY 1, 2 ORDER BY 1, 2`,
              runs.params,
            ),
        this.dataSource.query<{ cost: string }[]>(
          `SELECT COALESCE(SUM(a."costUsd"), 0) AS cost FROM ai_usages a ${usage.sql}
            AND a."userId" IN (SELECT "userId" FROM subscriptions
                               WHERE product = '${planProduct}' AND source = 'manual')`,
          usage.params,
        ),
        this.dataSource.query<
          { model: string; host: string | null; calls: string; billed: string; estimated: string }[]
        >(
          `SELECT a.model, a.host, COUNT(*) AS calls, SUM(a."billedUsd") AS billed,
                SUM(a."estimatedUsd") AS estimated
           FROM ai_usages a ${usage.sql}
            AND a."billedUsd" IS NOT NULL AND a."estimatedUsd" IS NOT NULL
          GROUP BY 1, 2 ORDER BY billed DESC`,
          usage.params,
        ),
      ]);
    return {
      from,
      to,
      totals: totals(total[0]),
      byDay: byDay.map((row) => Object.assign(totals(row), { day: day(row.day) })),
      byModel: byModel.map((row) => Object.assign(totals(row), { model: row.model })),
      byPurpose: byPurpose.map((row) => Object.assign(totals(row), { purpose: row.purpose })),
      byLane: byLane.map((row) => ({
        lane: row.lane ?? 'none',
        runs: num(row.runs),
        costUsd: num(row.cost),
        creditsMicros: num(row.credits),
      })),
      topUsers: topUsers.map((row) =>
        Object.assign(totals(row), { userId: row.userId, email: row.email }),
      ),
      credits: credits.map((row): AdminCreditsReportRow => {
        const revenueUsd = (num(row.credits) / MICROS_PER_CREDIT) * this.pricing.netPerCreditUsd();
        return {
          action: row.action ?? 'none',
          plan: row.plan ?? 'none',
          runs: num(row.runs),
          charged: num(row.charged),
          creditsMicros: num(row.credits),
          overflowMicros: num(row.overflow),
          costUsd: num(row.cost),
          revenueUsd,
          costShare: revenueUsd > 0 ? num(row.cost) / revenueUsd : null,
          nearCeiling: num(row.atBudget),
        };
      }),
      priceDrift: drift.map((row) => ({
        model: row.model,
        host: row.host ?? '-',
        calls: num(row.calls),
        billedUsd: num(row.billed),
        estimatedUsd: num(row.estimated),
      })),
      freePlanCostUsd: num(free[0]?.cost),
      netPerCreditUsd: this.pricing.netPerCreditUsd(),
    };
  }

  audit(query: AdminAuditQuery): Promise<AdminPage<AdminAuditRow>> {
    const filter = new SqlFilter();
    if (query.q) {
      const like = filter.param(`%${query.q}%`);
      filter.where(
        `(a.reason ILIKE ${like} OR a.action ILIKE ${like} OR a."targetId" = ${filter.param(query.q)})`,
      );
    }
    if (query.action) {
      filter.where(`a.action = ${filter.param(query.action)}`);
    }
    if (query.targetId) {
      filter.where(`a."targetId" = ${filter.param(query.targetId)}`);
    }
    if (query.from) {
      filter.where(`a."createdAt" >= ${filter.param(query.from)}::date`);
    }
    if (query.to) {
      filter.where(`a."createdAt" < (${filter.param(query.to)}::date + 1)`);
    }
    return pagedQuery<AdminAuditRow & { createdAt: Date }, AdminAuditRow>(this.dataSource, {
      select: `SELECT a.* FROM admin_actions a ${filter.sql}`,
      count: `SELECT COUNT(*) AS count FROM admin_actions a ${filter.sql}`,
      filter,
      order: orderBy(query, { createdAt: 'a."createdAt"' }, 'createdAt'),
      query,
      map: (row) => ({ ...row, createdAt: iso(row.createdAt)! }),
    });
  }

  async system(): Promise<AdminSystem> {
    const { SITES_PORT, MAX_PROJECTS_PER_USER, NODE_ENV } = this.config.get('core');
    const billing = this.config.get('billing');
    const ai = this.config.get('ai');
    const queues = await Promise.all(
      Object.values(QUEUE_NAMES).map(async (name) => {
        const queue = this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
        const [counts, workers] = await Promise.all([
          queue.getJobCounts('waiting', 'active', 'delayed', 'failed'),
          queue.getWorkersCount(),
        ]);
        return {
          name,
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          delayed: counts.delayed ?? 0,
          failed: counts.failed ?? 0,
          workers,
        };
      }),
    );
    const checks = await Promise.all([
      check('Database', () => this.dataSource.query('SELECT 1')),
      check('Redis', () => this.redis.ping()),
      check('Sites host', async () => {
        const response = await fetch(`http://127.0.0.1:${SITES_PORT}/_health`, {
          signal: AbortSignal.timeout(2_000),
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
      }),
      check('Worker', async () => {
        const workers = queues.reduce((sum, queue) => sum + queue.workers, 0);
        if (workers === 0) {
          throw new Error('No worker is connected to the queues.');
        }
        return `${workers} queue consumers`;
      }),
    ]);
    return {
      checks,
      queues,
      config: {
        NODE_ENV,
        BILLING_ENABLED: billing.BILLING_ENABLED,
        MAX_PROJECTS_PER_USER,
        MAX_PUBLISHED_SITES_PER_SUBSCRIPTION: billing.MAX_PUBLISHED_SITES_PER_SUBSCRIPTION,
        AI_PROVIDER: AI_PROVIDER.label,
        AI_MODEL_CHAT: ai.AI_MODEL_CHAT,
        AI_MODEL_BUILD: ai.AI_MODEL_BUILD,
        AI_MODEL_UTILITY: ai.AI_MODEL_UTILITY,
        AI_MAX_STEPS: ai.AI_MAX_STEPS,
        AI_MAX_INPUT_TOKENS: ai.AI_MAX_INPUT_TOKENS,
        // OS0.16: the hosted plans and welcome credits (none self-hosted).
        ...this.pricing.configSummary(),
      },
    };
  }
}
