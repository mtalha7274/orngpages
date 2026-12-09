import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import { REDIS_CLIENT } from '../redis/redis.module';
import { countersKey, DIRTY_KEY, visitorsKey } from './keys';

/** Most values kept per site, day, group and dimension; the rest are counted as "Other" (AS2.3). */
export const MAX_VALUES = 100;
/** Site-days flushed per run; the rest wait a minute. */
const BATCH = 500;

interface Row {
  group: string;
  dimension: string;
  value: string;
  pageviews: number;
  visits: number;
  visitors: number;
  actions: number;
}

/** Counter fields (`group\tdimension\tvalue\tmetric` → count) as rows, with "Other" past the cap. */
export function rowsFromCounters(
  fields: Record<string, string>,
  existing: Set<string>,
): Map<string, Row> {
  const rows = new Map<string, Row>();
  const perDimension = new Map<string, number>();
  for (const key of existing) {
    const [group, dimension] = key.split('\t');
    const scope = `${group}\t${dimension}`;
    perDimension.set(scope, (perDimension.get(scope) ?? 0) + 1);
  }
  // Values already stored first, so a known page never turns into "Other".
  const entries = Object.entries(fields).toSorted(([a], [b]) => {
    const known = (key: string) => (existing.has(key.split('\t').slice(0, 3).join('\t')) ? 0 : 1);
    return known(a) - known(b);
  });
  for (const [key, raw] of entries) {
    const [group, dimension, original, metric] = key.split('\t') as [
      string,
      string,
      string,
      string,
    ];
    const count = Number(raw);
    if (!Number.isFinite(count) || count === 0) {
      continue;
    }
    let value = original;
    const scope = `${group}\t${dimension}`;
    const id = `${scope}\t${value}`;
    if (dimension !== 'total' && !existing.has(id) && !rows.has(id)) {
      const used = perDimension.get(scope) ?? 0;
      if (used >= MAX_VALUES) {
        value = 'Other';
      } else {
        perDimension.set(scope, used + 1);
      }
    }
    const rowId = `${scope}\t${value}`;
    const row = rows.get(rowId) ?? {
      group,
      dimension,
      value,
      pageviews: 0,
      visits: 0,
      visitors: 0,
      actions: 0,
    };
    if (metric === 'p') row.pageviews += count;
    else if (metric === 'v') row.visits += count;
    else if (metric === 'a') row.actions += count;
    rows.set(rowId, row);
  }
  return rows;
}

/**
 * ANALYTICS-SEO-PLAN AS2.3 on the worker: every minute, each site-day's counters are renamed atomically (new beacons
 * start a fresh hash), added into `site_stats_daily`, then deleted. Visitors are written as the HyperLogLog's count
 * with `GREATEST`, so a retry never doubles them. A failed write puts the counts back for the next run.
 */
@Injectable()
export class AnalyticsFlushService {
  private readonly logger = new Logger(AnalyticsFlushService.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async flush(): Promise<number> {
    const members = (await this.redis.spop(DIRTY_KEY, BATCH)) ?? [];
    let flushed = 0;
    for (const member of members) {
      const [projectId, day] = member.split('|') as [string, string];
      try {
        // eslint-disable-next-line no-await-in-loop -- one site-day at a time keeps each write small
        await this.flushOne(projectId, day);
        flushed += 1;
      } catch (error) {
        this.logger.warn(
          `analytics.flush_failed project=${projectId} day=${day} error=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return flushed;
  }

  private async flushOne(projectId: string, day: string): Promise<void> {
    const live = countersKey(projectId, day);
    const taken = `${live}:f:${randomUUID()}`;
    try {
      await this.redis.rename(live, taken);
    } catch {
      return; // No counters (already flushed).
    }
    const fields = await this.redis.hgetall(taken);
    try {
      const stored = (await this.dataSource.query(
        `SELECT "sourceGroup", dimension, value FROM site_stats_daily WHERE "projectId" = $1 AND day = $2`,
        [projectId, day],
      )) as { sourceGroup: string; dimension: string; value: string }[];
      const existing = new Set(
        stored.map((row) => `${row.sourceGroup}\t${row.dimension}\t${row.value}`),
      );
      const rows = [...rowsFromCounters(fields, existing).values()];
      for (const row of rows) {
        if (row.dimension === 'total' && row.group !== 'bots') {
          // eslint-disable-next-line no-await-in-loop
          row.visitors = await this.redis.pfcount(visitorsKey(projectId, day, row.group));
        }
      }
      if (rows.length > 0) {
        await this.dataSource.query(
          `INSERT INTO site_stats_daily ("projectId", day, "sourceGroup", dimension, value, pageviews, visits, visitors, actions)
           SELECT $1::uuid, $2::date, * FROM unnest($3::text[], $4::text[], $5::text[], $6::int[], $7::int[], $8::int[], $9::int[])
           ON CONFLICT ("projectId", day, "sourceGroup", dimension, value) DO UPDATE SET
             pageviews = site_stats_daily.pageviews + EXCLUDED.pageviews,
             visits = site_stats_daily.visits + EXCLUDED.visits,
             visitors = GREATEST(site_stats_daily.visitors, EXCLUDED.visitors),
             actions = site_stats_daily.actions + EXCLUDED.actions`,
          [
            projectId,
            day,
            rows.map((row) => row.group),
            rows.map((row) => row.dimension),
            rows.map((row) => row.value),
            rows.map((row) => row.pageviews),
            rows.map((row) => row.visits),
            rows.map((row) => row.visitors),
            rows.map((row) => row.actions),
          ],
        );
      }
      await this.redis.del(taken);
    } catch (error) {
      // Put the counts back so the next run has them, then let the caller log it.
      const back = this.redis.multi();
      for (const [key, count] of Object.entries(fields)) {
        back.hincrby(live, key, Number(count));
      }
      back.sadd(DIRTY_KEY, `${projectId}|${day}`).del(taken);
      await back.exec();
      throw error;
    }
  }
}
