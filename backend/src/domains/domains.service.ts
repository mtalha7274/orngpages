import {
  normalizeDomainInput,
  type DomainDiagnosticsRecord,
  type DomainState,
} from '@repo/shared/domains';
import { domainChecks } from '../observability/metrics';
import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import { EntitlementService } from '../plans/entitlement.service';
import { PaymentRequiredException } from '../common/exceptions/payment-required.exception';
import { AppConfigService } from '../config/app-config.service';
import { DomainConnectionEntity, ProjectEntity } from '../database/entities';
import { EventBus } from '../events/event-bus.service';
import { NotificationsService } from '../notifications/notifications.service';
import { QUEUE_NAMES } from '../queue/queue-names';
import { REDIS_CLIENT } from '../redis/redis.module';
import { SITE_CACHE_INVALIDATE_CHANNEL } from '../publishing/deployments.service';
import { queueSiteRerender } from '../publishing/project-jobs';
import { DnsChecker } from './dns-checker';
import { DomainInstructionsBuilder } from './domain-instructions';
import { toDomainState, type StoredDiagnostics } from './domain-mapper';
import { PINNED_FETCHER, type PinnedFetcher } from './pinned-fetch';
import { RegistrarDetector } from './registrar-detector';
import { computeNextCheckAt } from './schedule';

@Injectable()
export class DomainsService {
  constructor(
    @InjectRepository(DomainConnectionEntity)
    private readonly connections: Repository<DomainConnectionEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectQueue(QUEUE_NAMES.domains) private readonly domainsQueue: Queue,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(PINNED_FETCHER) private readonly pinnedFetcher: PinnedFetcher,
    private readonly dnsChecker: DnsChecker,
    private readonly registrarDetector: RegistrarDetector,
    private readonly instructionsBuilder: DomainInstructionsBuilder,
    private readonly events: EventBus,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
    private readonly entitlements: EntitlementService,
  ) {}

  // TODO Phase 2: in-app domain purchase (register a new domain through a registrar API instead of only
  // connecting one the owner already bought elsewhere) would plug in here, alongside `connect` below.

  /** `PUT /projects/:projectId/domain` (B12.3.1). */
  async connect(project: ProjectEntity, rawDomain: string): Promise<DomainState> {
    // OFFER-PLAN OF1.10: Free's live project stays on its own address; a custom domain comes with a plan.
    if (!(await this.entitlements.currentPlan(project.userId))) {
      throw new PaymentRequiredException({
        code: 'PAYMENT_REQUIRED',
        message: 'Custom domains come with a plan. Your project stays live at its free address.',
      });
    }
    const normalized = normalizeDomainInput(rawDomain);
    const { ROOT_DOMAIN } = this.config.get('core');
    if (!normalized) {
      throw new ConflictException({
        code: 'INVALID_DOMAIN',
        message: "That doesn't look like a valid domain.",
      });
    }
    if (
      normalized.apexHostname === ROOT_DOMAIN ||
      normalized.apexHostname.endsWith(`.${ROOT_DOMAIN}`)
    ) {
      throw new ConflictException({
        code: 'SUBDOMAIN_NOT_ALLOWED',
        message: `${ROOT_DOMAIN} addresses are reserved. Bring a domain you own instead.`,
      });
    }
    const takenElsewhere = await this.connections.findOne({
      where: { hostname: normalized.hostname, status: 'CONNECTED' },
    });
    if (takenElsewhere && takenElsewhere.projectId !== project.id) {
      throw new ConflictException({
        code: 'DOMAIN_IN_USE',
        message: 'That domain is already connected to another project.',
      });
    }

    await this.connections.delete({ projectId: project.id });
    const registrarHint = await this.registrarDetector.detect(normalized.apexHostname);
    const connection = await this.connections.save(
      this.connections.create({
        projectId: project.id,
        hostname: normalized.hostname,
        apexHostname: normalized.apexHostname,
        includeApex: true,
        redirectApexToWww: true,
        status: 'PENDING_DNS',
        registrarHint,
        checkCount: 0,
      }),
    );

    return this.runCheck(connection);
  }

  /** `GET /projects/:projectId/domain` (B12.3.2). */
  async get(project: ProjectEntity): Promise<DomainState> {
    const connection = await this.connections.findOne({ where: { projectId: project.id } });
    if (!connection) {
      throw new NotFoundException();
    }
    return toDomainState(connection, this.instructionsBuilder);
  }

  /** `POST /projects/:projectId/domain/check` (B12.3.3): also restarts the schedule when it had gone
   * `STALE` (`runCheck` always reschedules based on the *current* check's outcome). */
  async checkNow(project: ProjectEntity): Promise<DomainState> {
    const connection = await this.connections.findOne({ where: { projectId: project.id } });
    if (!connection) {
      throw new NotFoundException();
    }
    return this.runCheck(connection);
  }

  /** `DELETE /projects/:projectId/domain` (B12.3.4). */
  async remove(project: ProjectEntity): Promise<void> {
    const connection = await this.connections.findOne({ where: { projectId: project.id } });
    if (!connection) {
      throw new NotFoundException();
    }
    await this.connections.delete(connection.id);
    await this.projects.update(project.id, { customDomain: null });
    await this.redis.publish(
      SITE_CACHE_INVALIDATE_CHANNEL,
      JSON.stringify({ hosts: [connection.hostname, connection.apexHostname] }),
    );
    // ANALYTICS-SEO-PLAN AS1.1: the live pages name the subdomain again.
    if (project.customDomain) {
      await queueSiteRerender(this.publishQueue, project.id);
    }
  }

  /** Scheduled poll (B12.4, worker `domains` queue). */
  async runScheduledCheck(connectionId: string): Promise<void> {
    const connection = await this.connections.findOne({ where: { id: connectionId } });
    if (!connection) {
      return;
    }
    await this.runCheck(connection);
  }

  /** Enqueues every connection whose `nextCheckAt` is due (the sweeper job, B12.4.5). */
  async enqueueDueChecks(): Promise<void> {
    const due = await this.connections
      .createQueryBuilder('connection')
      .where('connection.nextCheckAt IS NOT NULL AND connection.nextCheckAt <= :now', {
        now: new Date(),
      })
      .getMany();
    for (const connection of due) {
      // eslint-disable-next-line no-await-in-loop
      await this.domainsQueue.add(
        'check',
        { connectionId: connection.id },
        { jobId: `domain-check-${connection.id}-${Date.now()}` },
      );
    }
  }

  /** The actual check + status-machine transition + side effects, shared by every caller above. */
  private async runCheck(connection: DomainConnectionEntity): Promise<DomainState> {
    const result = await this.dnsChecker.check(connection);
    const foundCount = result.records.filter((record) => record.finding === 'found').length;
    const wasConnected = connection.status === 'CONNECTED';
    const previous = connection.diagnostics as StoredDiagnostics | null;
    const previousFailures = previous?.consecutiveFailures ?? 0;
    const { records, missStreaks } = smoothRecords(result.records, previous);

    let status = connection.status;
    let consecutiveFailures = 0;
    if (foundCount === result.records.length && result.reachable) {
      status = 'CONNECTED';
    } else if (wasConnected) {
      consecutiveFailures = previousFailures + 1;
      status = consecutiveFailures >= 3 ? 'MISCONFIGURED' : 'CONNECTED';
    } else {
      const shownFound = records.filter((record) => record.finding === 'found').length;
      status = shownFound > 0 ? 'PARTIAL' : 'PENDING_DNS';
    }

    domainChecks.inc({ status });
    const now = new Date();
    // A manual re-check restarts the schedule from now rather than staying permanently `STALE` (B12.3.3) —
    // the schedule is otherwise anchored to `createdAt`, which a stale connection would never age out of.
    const scheduleAnchor = connection.status === 'STALE' ? now : connection.createdAt;
    const nextCheckAt = computeNextCheckAt({ createdAt: scheduleAnchor, status }, now);
    const diagnostics: StoredDiagnostics = {
      records,
      tlsReady: status === 'CONNECTED',
      reachable: result.reachable,
      extraRecords: result.extraRecords,
      consecutiveFailures,
      missStreaks,
    };

    await this.connections.update(connection.id, {
      status: nextCheckAt === null ? 'STALE' : status,
      diagnostics,
      checkCount: connection.checkCount + 1,
      lastCheckedAt: now,
      nextCheckAt,
      connectedAt:
        status === 'CONNECTED' ? (connection.connectedAt ?? now) : connection.connectedAt,
    });

    if (status === 'CONNECTED' && !wasConnected) {
      await this.onConnected(connection);
    }
    if (status === 'MISCONFIGURED' && wasConnected && consecutiveFailures === 3) {
      await this.onMisconfigured(connection);
    }

    const updated = await this.connections.findOneOrFail({ where: { id: connection.id } });
    if (updated.status !== connection.status) {
      const project = await this.projects.findOne({ where: { id: connection.projectId } });
      if (project) {
        await this.events.publish(project.userId, {
          type: 'domain.updated',
          projectId: connection.projectId,
        });
      }
    }
    return toDomainState(updated, this.instructionsBuilder);
  }

  /** B12.4.6. */
  private async onConnected(connection: DomainConnectionEntity): Promise<void> {
    await this.projects.update(connection.projectId, { customDomain: connection.hostname });
    await this.redis.publish(
      SITE_CACHE_INVALIDATE_CHANNEL,
      JSON.stringify({ hosts: [connection.hostname, connection.apexHostname] }),
    );
    // ANALYTICS-SEO-PLAN AS1.1: the live pages (canonical, sitemap, robots.txt) name the domain, not the subdomain
    // that now redirects to it.
    await queueSiteRerender(this.publishQueue, connection.projectId);
    // Warms on-demand TLS issuance for the new hostname; failure here doesn't block going live. Pinned to
    // SITES_IPV4 for the same DNS-rebinding reason as `DnsChecker.proveReachability` (B14.1.3).
    const { SITES_IPV4 } = this.config.get('hosting');
    await this.pinnedFetcher
      .fetch(connection.hostname, SITES_IPV4, { path: '/', protocol: 'https', timeoutMs: 5_000 })
      .catch(() => undefined);
    const project = await this.projects.findOne({ where: { id: connection.projectId } });
    if (project) {
      await this.notifications.create(project.userId, project.id, 'DOMAIN_CONNECTED', {
        hostname: connection.hostname,
      });
    }
  }

  /** B12.4.4's third consecutive failed check while `CONNECTED`. */
  private async onMisconfigured(connection: DomainConnectionEntity): Promise<void> {
    const project = await this.projects.findOne({ where: { id: connection.projectId } });
    if (project) {
      await this.notifications.create(project.userId, project.id, 'DOMAIN_BROKEN', {
        hostname: connection.hostname,
      });
    }
  }
}

/**
 * DOMAIN-CONNECT-PLAN N3.1: a record that was `found` and now reads `missing` (one resolver lagging, one slow reply)
 * keeps showing `found` until it's missing on 2 checks in a row. `wrong` shows at once. Only what the owner sees
 * is smoothed: `CONNECTED` still needs every record found and the site reachable on the same check.
 */
function smoothRecords(
  current: DomainDiagnosticsRecord[],
  previous: StoredDiagnostics | null,
): { records: DomainDiagnosticsRecord[]; missStreaks: Record<string, number> } {
  const missStreaks: Record<string, number> = {};
  const records = current.map((record) => {
    const key = `${record.type} ${record.host}`;
    const before = previous?.records.find((old) => `${old.type} ${old.host}` === key);
    if (record.finding === 'missing' && before?.finding === 'found') {
      const streak = (previous?.missStreaks?.[key] ?? 0) + 1;
      if (streak < 2) {
        missStreaks[key] = streak;
        return before;
      }
    }
    return record;
  });
  return { records, missStreaks };
}
