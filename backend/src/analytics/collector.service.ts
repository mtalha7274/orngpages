import { createHash, randomBytes } from 'node:crypto';
import { type ActionKind, classifySource, cleanTag, type VisitBeacon } from '@repo/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import { REDIS_CLIENT } from '../redis/redis.module';
import { GeoService } from './geo.service';
import {
  COUNTER_TTL_SECONDS,
  countersKey,
  DIRTY_KEY,
  field,
  LIVE_WINDOW_MS,
  liveKey,
  saltKey,
  VISIT_IDLE_SECONDS,
  visitKey,
  visitorsKey,
  zoneKey,
} from './keys';
import { dayIn, projectTimeZone } from './time-zone';
import { browserOf, crawlerOf, deviceOf } from './user-agent';

/** Counts one IP may add per site per hour: a person browsing a few pages, not a script. */
const COUNTS_PER_IP_PER_HOUR = 60;
const ZONE_CACHE_MS = 10 * 60 * 1000;

/** What a visit keeps for every page in it (AS2.2: clicking around doesn't turn it into "Direct"). */
interface VisitAttributes {
  /** Source group and name. */
  g: string;
  s: string;
  /** Country, device, browser, campaign. */
  c: string;
  d: string;
  b: string;
  m?: string;
}

export interface Visitor {
  projectId: string;
  ip: string;
  ua: string;
}

/** A page path as counted: no query, no trailing slash, bounded. App routes arrive as their pattern (`/p/:id`). */
export function countedPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/')) {
    return null;
  }
  const path = value.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
  return path.length <= 200 && /^[\w\-./:~%]+$/.test(path) ? path : null;
}

/** A referrer host as counted: a plain hostname, or nothing. */
function referrerHost(value: string | undefined): string | undefined {
  const host = value?.trim().toLowerCase();
  return host && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : undefined;
}

/**
 * ANALYTICS-SEO-PLAN AS2.2-AS2.7 on the `sites` process: turns beacons into counters in Redis. A visitor is
 * `sha256(today's salt, site, IP, user agent)`: the salt changes every UTC day and is deleted after 48 hours, so no
 * visitor can be followed across days, and no hash, IP or user agent is ever written to Postgres. A worker job
 * flushes the counters into `site_stats_daily` every minute (`AnalyticsFlushService`).
 */
@Injectable()
export class AnalyticsCollectorService {
  private readonly salts = new Map<string, string>();
  private readonly zones = new Map<string, { zone: string; at: number }>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly geo: GeoService,
  ) {}

  /** AS2.1: one page shown. */
  async pageview(input: {
    visitor: Visitor;
    beacon: VisitBeacon;
    siteHost: string;
    platformHost: boolean;
    cfCountry?: string;
    now?: Date;
  }): Promise<void> {
    const path = countedPath(input.beacon.path);
    if (!path || !(await this.underIpCap(input.visitor))) {
      return;
    }
    const now = input.now ?? new Date();
    const visitor = await this.visitorHash(input.visitor, now);
    const key = visitKey(input.visitor.projectId, visitor);
    const open = await this.redis.get(key);
    let visit: VisitAttributes;
    const isNew = !open;
    if (open) {
      visit = JSON.parse(open) as VisitAttributes;
    } else {
      const ref = referrerHost(input.beacon.ref);
      const source = classifySource({
        // The site's own address isn't a source (an old page linking to itself).
        referrerHost: ref && ref !== input.siteHost ? ref : undefined,
        utmSource: input.beacon.us,
        utmMedium: input.beacon.um,
        adClick: input.beacon.ad === 1,
      });
      visit = {
        g: source.group,
        s: source.name,
        c:
          this.geo.country({
            ip: input.visitor.ip,
            cfCountry: input.cfCountry,
            platformHost: input.platformHost,
          }) ?? 'Unknown',
        d: deviceOf(input.visitor.ua),
        b: browserOf(input.visitor.ua),
        m: cleanTag(input.beacon.uc),
      };
    }
    const day = dayIn(await this.zoneOf(input.visitor.projectId), now);
    const counters = countersKey(input.visitor.projectId, day);
    const visits = isNew ? 1 : 0;
    const multi = this.redis.multi();
    multi.set(key, JSON.stringify(visit), 'EX', VISIT_IDLE_SECONDS);
    for (const group of ['all', visit.g]) {
      multi.hincrby(counters, field(group, 'total', '', 'p'), 1);
      if (visits) {
        multi.hincrby(counters, field(group, 'total', '', 'v'), 1);
      }
      // A 404 is a broken link to show on the SEO page, not a page of the site.
      multi.hincrby(counters, field(group, input.beacon.nf ? 'not_found' : 'page', path, 'p'), 1);
      if (visits) {
        multi.hincrby(counters, field(group, 'source', visit.s, 'v'), 1);
        multi.hincrby(counters, field(group, 'country', visit.c, 'v'), 1);
        multi.hincrby(counters, field(group, 'device', visit.d, 'v'), 1);
        multi.hincrby(counters, field(group, 'browser', visit.b, 'v'), 1);
        if (visit.m) {
          multi.hincrby(counters, field(group, 'campaign', visit.m, 'v'), 1);
        }
      }
      const visitorsSet = visitorsKey(input.visitor.projectId, day, group);
      multi.pfadd(visitorsSet, visitor);
      multi.expire(visitorsSet, COUNTER_TTL_SECONDS);
    }
    multi.expire(counters, COUNTER_TTL_SECONDS);
    multi.sadd(DIRTY_KEY, `${input.visitor.projectId}|${day}`);
    const live = liveKey(input.visitor.projectId);
    multi.zadd(live, now.getTime(), visitor);
    multi.zremrangebyscore(live, 0, now.getTime() - LIVE_WINDOW_MS);
    multi.expire(live, 600);
    await multi.exec();
  }

  /**
   * AS2.6: something a visitor did (a lead, a call tap, an order, a sign-up), counted with the source of the visit
   * it came from. A visitor with no open visit (it finished on another device, or the visit timed out) is "Unknown".
   */
  async action(visitor: Visitor, kind: ActionKind, now = new Date()): Promise<void> {
    const hash = await this.visitorHash(visitor, now);
    const open = await this.redis.get(visitKey(visitor.projectId, hash));
    const visit = open ? (JSON.parse(open) as VisitAttributes) : null;
    const day = dayIn(await this.zoneOf(visitor.projectId), now);
    const counters = countersKey(visitor.projectId, day);
    const multi = this.redis.multi();
    for (const group of visit ? ['all', visit.g] : ['all']) {
      multi.hincrby(counters, field(group, 'action', kind, 'a'), 1);
    }
    multi.hincrby(
      counters,
      field('all', 'action_source', `${kind}|${visit?.s ?? 'Unknown'}`, 'a'),
      1,
    );
    multi.expire(counters, COUNTER_TTL_SECONDS);
    multi.sadd(DIRTY_KEY, `${visitor.projectId}|${day}`);
    await multi.exec();
  }

  /** AS2.10: a search engine or AI crawler fetched a page (a lower bound: the CDN answers some from its cache). */
  async crawler(projectId: string, ua: string | undefined, now = new Date()): Promise<void> {
    const name = crawlerOf(ua);
    if (!name) {
      return;
    }
    const day = dayIn(await this.zoneOf(projectId), now);
    const counters = countersKey(projectId, day);
    await this.redis
      .multi()
      .hincrby(counters, field('bots', 'crawler', name, 'p'), 1)
      .expire(counters, COUNTER_TTL_SECONDS)
      .sadd(DIRTY_KEY, `${projectId}|${day}`)
      .exec();
  }

  /** AS2.7: people on the site in the last 5 minutes. */
  async liveCount(projectId: string, now = new Date()): Promise<number> {
    return this.redis.zcount(liveKey(projectId), now.getTime() - LIVE_WINDOW_MS, '+inf');
  }

  private async underIpCap(visitor: Visitor): Promise<boolean> {
    const key = `site-stats:${visitor.projectId}:${visitor.ip}:${new Date().getUTCHours()}`;
    const seen = await this.redis.incr(key);
    if (seen === 1) {
      await this.redis.expire(key, 60 * 60);
    }
    return seen <= COUNTS_PER_IP_PER_HOUR;
  }

  private async visitorHash(visitor: Visitor, now: Date): Promise<string> {
    const utcDay = now.toISOString().slice(0, 10);
    let salt = this.salts.get(utcDay);
    if (!salt) {
      await this.redis.set(saltKey(utcDay), randomBytes(32).toString('hex'), 'EX', 48 * 3600, 'NX');
      salt = (await this.redis.get(saltKey(utcDay)))!;
      this.salts.clear();
      this.salts.set(utcDay, salt);
    }
    return createHash('sha256')
      .update(`${salt}\n${visitor.projectId}\n${visitor.ip}\n${visitor.ua}`)
      .digest('hex')
      .slice(0, 32);
  }

  /**
   * AS2.4: the store's time zone (live `app/settings.json`), else the business's country, else UTC. Shared through
   * Redis, because the App API process (orders, sign-ups) runs on a database role that can't read `projects`.
   */
  private async zoneOf(projectId: string): Promise<string> {
    const cached = this.zones.get(projectId);
    if (cached && Date.now() - cached.at < ZONE_CACHE_MS) {
      return cached.zone;
    }
    const shared = await this.redis.get(zoneKey(projectId)).catch(() => null);
    let zone = shared;
    if (!zone) {
      try {
        const [row] = (await this.dataSource.query(
          `SELECT p."siteSettings"->'address'->>'country' AS country,
                  d."appDefinition"->'settings'->>'timezone' AS "storeZone"
             FROM projects p LEFT JOIN deployments d ON d.id = p."activeDeploymentId"
            WHERE p.id = $1`,
          [projectId],
        )) as { country: string | null; storeZone: string | null }[];
        zone = projectTimeZone({ storeZone: row?.storeZone, country: row?.country });
        await this.redis.set(zoneKey(projectId), zone, 'EX', 3600).catch(() => undefined);
      } catch {
        zone = 'UTC';
      }
    }
    this.zones.set(projectId, { zone, at: Date.now() });
    return zone;
  }
}
