/** ANALYTICS-SEO-PLAN AS2.3: the Redis keys behind the counters. Nothing here names a visitor except by a hash. */

/** Today's counters for one site and day: a hash of `group\tdimension\tvalue\tmetric` → count. */
export const countersKey = (projectId: string, day: string) => `an:c:${projectId}:${day}`;
/** Visitors per site, day and group, as a HyperLogLog of visitor hashes. */
export const visitorsKey = (projectId: string, day: string, group: string) =>
  `an:v:${projectId}:${day}:${group}`;
/** An open visit (30 idle minutes): its source and the visitor's country, device and browser. */
export const visitKey = (projectId: string, visitor: string) => `an:visit:${projectId}:${visitor}`;
/** Visitors seen in the last few minutes, by when. */
export const liveKey = (projectId: string) => `an:live:${projectId}`;
/** `projectId|day` pairs with counters to flush. */
export const DIRTY_KEY = 'an:dirty';
/** The day's salt (UTC day); deleted after 48 hours, so yesterday's hashes can't be recomputed. */
export const saltKey = (utcDay: string) => `an:salt:${utcDay}`;

/** A site's time zone for day buckets (AS2.4), shared between processes. */
export const zoneKey = (projectId: string) => `an:zone:${projectId}`;

/** A counter field. Values never contain tabs (they're cleaned before they get here). */
export const field = (group: string, dimension: string, value: string, metric: Metric) =>
  `${group}\t${dimension}\t${value}\t${metric}`;

/** `p` page views, `v` visits, `a` actions. */
export type Metric = 'p' | 'v' | 'a';

export const VISIT_IDLE_SECONDS = 30 * 60;
export const LIVE_WINDOW_MS = 5 * 60 * 1000;
/** Counters and visitor sets outlive their day by a little, in case a flush is late. */
export const COUNTER_TTL_SECONDS = 3 * 24 * 60 * 60;
