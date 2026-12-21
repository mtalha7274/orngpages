import { createHash } from 'node:crypto';
import type { BackendAlert } from '@repo/shared/backend';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProjectBackendEntity, ProjectEntity } from '../../database/entities';
import { NotificationsService } from '../../notifications/notifications.service';
import { describeSupabaseError } from './supabase-api';
import { SupabaseBackendService } from './supabase-backend.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabasePublishCheckService } from './supabase-publish-check.service';
import { SupabaseSignInService } from './supabase-sign-in.service';

const DAY_MS = 24 * 60 * 60_000;
/**
 * EB0.13: reading the rules is a query on the owner's database, and a free project pauses after about a week without
 * any. Ours come further apart than that, so the check never keeps a quiet one awake.
 */
const FREE_RULES_EVERY_MS = 8 * DAY_MS;
const PAID_RULES_EVERY_MS = 20 * 60 * 60_000;
/** Per run of the job, one after another: the rest wait for the next one. */
const AT_ONCE = 20;
/** An approval nobody chose a project with: the owner may still be about to. */
const UNUSED_AFTER_DAYS = 7;

const openKey = (message: string) =>
  `open:${createHash('sha256').update(message).digest('hex').slice(0, 24)}`;

/**
 * EXTERNAL-BACKEND-PLAN EB6.2: once a day, every connected backend: how it's doing, its addresses, and for a live app
 * whether a stranger can read what they shouldn't. The owner hears of each problem once, and again if it comes back.
 */
@Injectable()
export class SupabaseDailyCheckService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly service: SupabaseBackendService,
    private readonly publishCheck: SupabasePublishCheckService,
    private readonly signIn: SupabaseSignInService,
    private readonly connections: SupabaseConnectionsService,
    private readonly notifications: NotificationsService,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  /** The ones whose day is over, oldest first. */
  async run(): Promise<void> {
    const due = await this.backends.query<{ id: string }[]>(
      `SELECT b.id FROM project_backends b JOIN projects p ON p.id = b."projectId"
        WHERE b."nextCheckAt" <= now() AND p."deletedAt" IS NULL
        ORDER BY b."nextCheckAt" LIMIT $1`,
      [AT_ONCE],
    );
    /* eslint-disable no-await-in-loop -- one after another: nobody waits for this, and Supabase has limits */
    for (const { id } of due) {
      try {
        await this.look(id);
      } catch (error) {
        this.logger.warn(`supabase.daily_failed backendId=${id} ${describeSupabaseError(error)}`);
      }
    }
    for (const { id } of await this.unused()) await this.connections.release(id);
    /* eslint-enable no-await-in-loop */
  }

  private async look(id: string): Promise<void> {
    // Moved on first: one that always fails doesn't hold up the others.
    await this.backends.update({ id }, { nextCheckAt: new Date(Date.now() + DAY_MS) });
    const found = await this.backends.findOne({ where: { id } });
    const project = found && (await this.projects.findOne({ where: { id: found.projectId } }));
    if (!project || !(await this.service.availableFor(project))) return;
    const backend = await this.service.check(found);
    if (backend.status === 'ready')
      await this.signIn.followAddressesSafely(project.id, { always: true });
    if (project.status !== 'PUBLISHED') return;

    const before = new Set(backend.reported);
    let open = backend.reported.filter((key) => key.startsWith('open:'));
    const alerts: BackendAlert[] = [];
    if (backend.status === 'ready' && rulesDue(backend)) {
      const checked = await this.publishCheck.check(project);
      if (checked?.access) {
        await this.backends.update({ id }, { rulesCheckedAt: new Date() });
        open = checked.blocking.map(openKey);
        const news = checked.blocking.filter((message) => !before.has(openKey(message)));
        if (news.length > 0) alerts.push({ problem: 'open', lines: news });
      }
    }
    const down = backend.status === 'paused' || backend.status === 'gone' ? backend.status : null;
    if (down && !before.has(down)) alerts.push({ problem: down, name: backend.name });
    // Not reached today: what was wrong before may still be, and isn't news.
    const unknown = ['unreachable', 'revoked', 'starting'].includes(backend.status);
    const reported = unknown ? backend.reported : [...(down ? [down] : []), ...open];

    for (const alert of alerts) {
      // eslint-disable-next-line no-await-in-loop -- two at most
      await this.notifications.create(project.userId, project.id, 'BACKEND_ALERT', alert);
      this.logger.warn(`supabase.alert projectId=${project.id} problem=${alert.problem}`);
    }
    await this.backends.update({ id }, { reported });
  }

  private unused(): Promise<{ id: string }[]> {
    return this.backends.query(
      `SELECT c.id FROM supabase_connections c
        WHERE c."updatedAt" < now() - make_interval(days => $1)
          AND NOT EXISTS (SELECT 1 FROM project_backends b WHERE b."connectionId" = c.id)
        ORDER BY c."updatedAt" LIMIT $2`,
      [UNUSED_AFTER_DAYS, AT_ONCE],
    );
  }
}

function rulesDue({ freePlan, rulesCheckedAt }: ProjectBackendEntity): boolean {
  // Not known yet counts as free: the careful side.
  const every = freePlan === false ? PAID_RULES_EVERY_MS : FREE_RULES_EVERY_MS;
  return Date.now() - (rulesCheckedAt?.getTime() ?? 0) >= every;
}
