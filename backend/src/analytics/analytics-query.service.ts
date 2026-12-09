import {
  ACTION_KINDS,
  type AnalyticsBreakdownRow,
  type AnalyticsNumbers,
  type AnalyticsQuery,
  type AnalyticsResponse,
  isAiSource,
  SOURCE_GROUPS,
  type SourceGroup,
} from '@repo/shared';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { dayIn, projectTimeZone } from './time-zone';

const BREAKDOWN_ROWS = 10;
const DAYS: Record<AnalyticsQuery['range'], number> = { today: 1, '7d': 7, '30d': 30, '12m': 365 };

interface AggregateRow {
  g: string;
  d: string;
  v: string;
  pageviews: number;
  visits: number;
  visitors: number;
  actions: number;
}

/** `YYYY-MM-DD` plus `days` (negative goes back). */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const zero = (): AnalyticsNumbers => ({ visits: 0, visitors: 0, pageviews: 0 });

/** ANALYTICS-SEO-PLAN AS3.2: the Analytics page's numbers, read from the daily rollups. */
@Injectable()
export class AnalyticsQueryService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async read(
    projectId: string,
    query: AnalyticsQuery,
    now = new Date(),
  ): Promise<AnalyticsResponse> {
    const [project] = (await this.dataSource.query(
      `SELECT p."publishedAt", p."siteSettings"->'address'->>'country' AS country,
              d."appDefinition"->'settings'->>'timezone' AS "storeZone"
         FROM projects p LEFT JOIN deployments d ON d.id = p."activeDeploymentId"
        WHERE p.id = $1`,
      [projectId],
    )) as { publishedAt: Date | null; country: string | null; storeZone: string | null }[];
    const timeZone = projectTimeZone({ storeZone: project?.storeZone, country: project?.country });
    const days = DAYS[query.range];
    const to = dayIn(timeZone, now);
    const from = addDays(to, -(days - 1));
    const previousFrom = addDays(from, -days);
    const previousTo = addDays(from, -1);

    const [rows, daily, previousRows] = await Promise.all([
      this.dataSource.query<AggregateRow[]>(
        `SELECT "sourceGroup" AS g, dimension AS d, value AS v,
                SUM(pageviews)::int AS pageviews, SUM(visits)::int AS visits,
                SUM(visitors)::int AS visitors, SUM(actions)::int AS actions
           FROM site_stats_daily
          WHERE "projectId" = $1 AND day BETWEEN $2 AND $3
          GROUP BY 1, 2, 3`,
        [projectId, from, to],
      ),
      this.dataSource.query<({ day: string } & AnalyticsNumbers)[]>(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, pageviews, visits, visitors
           FROM site_stats_daily
          WHERE "projectId" = $1 AND "sourceGroup" = $2 AND dimension = 'total' AND value = ''
            AND day BETWEEN $3 AND $4`,
        [projectId, query.group, from, to],
      ),
      this.dataSource.query<Partial<AnalyticsNumbers>[]>(
        `SELECT SUM(pageviews)::int AS pageviews, SUM(visits)::int AS visits, SUM(visitors)::int AS visitors
           FROM site_stats_daily
          WHERE "projectId" = $1 AND "sourceGroup" = $2 AND dimension = 'total' AND value = ''
            AND day BETWEEN $3 AND $4`,
        [projectId, query.group, previousFrom, previousTo],
      ),
    ]);

    const of = (group: string, dimension: string) =>
      rows.filter((row) => row.g === group && row.d === dimension);
    const numbers = (row: AggregateRow | undefined): AnalyticsNumbers =>
      row ? { visits: row.visits, visitors: row.visitors, pageviews: row.pageviews } : zero();
    const top = (dimension: string, metric: 'visits' | 'pageviews'): AnalyticsBreakdownRow[] =>
      of(query.group, dimension)
        .map((row) => ({ value: row.v, count: row[metric] }))
        .filter((row) => row.count > 0)
        .toSorted((a, b) => b.count - a.count || a.value.localeCompare(b.value))
        .slice(0, BREAKDOWN_ROWS);

    const groups = Object.fromEntries(
      (['all', ...SOURCE_GROUPS] as const).map((group) => [
        group,
        numbers(of(group, 'total')[0]).visits,
      ]),
    ) as Record<'all' | SourceGroup, number>;

    const searchSources = of('search', 'source');
    const actions = ACTION_KINDS.map((kind) => {
      const count = of(query.group, 'action').find((row) => row.v === kind)?.actions ?? 0;
      const sources =
        query.group === 'all'
          ? of('all', 'action_source')
              .filter((row) => row.v.startsWith(`${kind}|`))
              .map((row) => ({ value: row.v.slice(kind.length + 1), count: row.actions }))
              .toSorted((a, b) => b.count - a.count)
              .slice(0, 5)
          : [];
      return { kind, count, sources };
    });

    const previous = previousRows[0] ?? {};
    return {
      range: query.range,
      group: query.group,
      from,
      to,
      timeZone,
      groups,
      totals: numbers(of(query.group, 'total')[0]),
      previous: {
        visits: previous.visits ?? 0,
        visitors: previous.visitors ?? 0,
        pageviews: previous.pageviews ?? 0,
      },
      series: buildSeries(from, days, query.range === '12m', daily),
      breakdowns: {
        source: top('source', 'visits'),
        page: top('page', 'pageviews'),
        country: top('country', 'visits'),
        device: top('device', 'visits'),
        campaign: top('campaign', 'visits'),
      },
      searchSplit:
        query.group === 'search'
          ? {
              ai: searchSources
                .filter((row) => isAiSource(row.v))
                .reduce((sum, row) => sum + row.visits, 0),
              search: searchSources
                .filter((row) => !isAiSource(row.v))
                .reduce((sum, row) => sum + row.visits, 0),
            }
          : undefined,
      actions,
      publishedAt: project?.publishedAt ? new Date(project.publishedAt).toISOString() : null,
    };
  }
}

/** Every day of the range (or month, for 12 months) with its numbers, zeros included. */
export function buildSeries(
  from: string,
  days: number,
  monthly: boolean,
  daily: ({ day: string } & AnalyticsNumbers)[],
): ({ bucket: string } & AnalyticsNumbers)[] {
  const byDay = new Map(daily.map((row) => [row.day, row]));
  const buckets = new Map<string, AnalyticsNumbers>();
  for (let offset = 0; offset < days; offset += 1) {
    const day = addDays(from, offset);
    const bucket = monthly ? day.slice(0, 7) : day;
    const sum = buckets.get(bucket) ?? zero();
    const row = byDay.get(day);
    if (row) {
      sum.visits += row.visits;
      sum.visitors += row.visitors;
      sum.pageviews += row.pageviews;
    }
    buckets.set(bucket, sum);
  }
  return [...buckets].map(([bucket, values]) => Object.assign({ bucket }, values));
}
