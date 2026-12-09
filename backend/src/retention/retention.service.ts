import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { PROJECT_RETENTION } from '@repo/shared/plans';
import { type DataSource, IsNull, Not, Repository } from 'typeorm';
import { EntitlementService } from '../plans/entitlement.service';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity } from '../database/entities';
import type { MailTransport } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { projectDeletionNoticeTemplate } from '../mail/templates/retention-emails';
import { ProjectLifecycleService } from '../publishing/project-lifecycle.service';

type Reason = 'plan_ended' | 'inactive';

interface Candidate {
  id: string;
  email: string;
  planEndedAt: Date | null;
  lastActiveAt: Date;
  deletionDueAt: Date | null;
  deletionNoticeDays: number | null;
  deletionReason: Reason | null;
}

const DAY_MS = 24 * 60 * 60_000;

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

/**
 * OFFER-PLAN OF7: once a day, the projects of accounts without a plan are deleted when their time is up: 90 days after
 * a plan ended (reminders 14 and 3 days before), or 12 months without a sign-in or any activity on a Free account
 * (reminders 30 and 7 days before). Deleting is the owner's own delete (soft, restorable for 7 days, then purged with
 * its files by the nightly purge). The account and its pack credits stay. After a plan ends the account is Free, so
 * its one live project (OFFER-PLAN OF1.10, kept live by `applyLapse`) stays; only inactivity deletes it.
 *
 * No one loses a project with less notice than promised: the first reminder fixes the date (`deletionDueAt`) at the
 * later of the due date and the reminder's days from now, and the last reminder always goes out before it. A new plan
 * (`restoreLapsedProjects`) or any activity (`JwtAuthGuard`) clears it. With billing off (development) nothing runs.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly lifecycle: ProjectLifecycleService,
    private readonly entitlements: EntitlementService,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly config: AppConfigService,
  ) {}

  async run(now = new Date()): Promise<void> {
    if (!this.config.get('billing').BILLING_ENABLED) {
      return;
    }
    const firstInactiveNotice = PROJECT_RETENTION.inactiveFreeNotices[0];
    const candidates = await this.dataSource.query<Candidate[]>(
      `SELECT u.id, u.email, u."planEndedAt", u."lastActiveAt", u."deletionDueAt", u."deletionNoticeDays",
              u."deletionReason"
         FROM users u
        WHERE u.product = 'pages'
          AND EXISTS (SELECT 1 FROM projects p WHERE p."userId" = u.id AND p."deletedAt" IS NULL)
          AND (u."planEndedAt" IS NOT NULL
               OR u."deletionDueAt" IS NOT NULL
               OR u."lastActiveAt" < $1)`,
      [
        new Date(
          addMonths(now, -PROJECT_RETENTION.inactiveFreeMonths).getTime() +
            firstInactiveNotice * DAY_MS,
        ),
      ],
    );
    for (const user of candidates) {
      try {
        // eslint-disable-next-line no-await-in-loop -- accounts one at a time
        await this.handle(user, now);
      } catch (error) {
        this.logger.error(
          `retention.failed userId=${user.id} error=${error instanceof Error ? error.stack : String(error)}`,
        );
      }
    }
  }

  private async handle(user: Candidate, now: Date): Promise<void> {
    if (await this.entitlements.currentPlan(user.id)) {
      if (user.deletionDueAt) {
        await this.save(user.id, null, null, null);
      }
      return;
    }
    const reason: Reason = user.planEndedAt ? 'plan_ended' : 'inactive';
    const base =
      reason === 'plan_ended'
        ? new Date(user.planEndedAt!.getTime() + PROJECT_RETENTION.planEndedDays * DAY_MS)
        : addMonths(user.lastActiveAt, PROJECT_RETENTION.inactiveFreeMonths);
    const [first, last] =
      reason === 'plan_ended'
        ? PROJECT_RETENTION.planEndedNotices
        : PROJECT_RETENTION.inactiveFreeNotices;
    let due = user.deletionDueAt;
    let sent = user.deletionNoticeDays;
    // Another reason, or a later start (a newer plan end, newer activity): the reminders start over.
    if (user.deletionReason !== reason || (due && due < base)) {
      due = null;
      sent = null;
    }
    if (!due) {
      if (now.getTime() < base.getTime() - first * DAY_MS) {
        if (user.deletionDueAt) {
          await this.save(user.id, null, null, null);
        }
        return;
      }
      const fixed = new Date(Math.max(base.getTime(), now.getTime() + first * DAY_MS));
      await this.remind(user, reason, fixed, now);
      await this.save(user.id, fixed, first, reason);
      return;
    }
    if (sent !== last) {
      if (now.getTime() >= due.getTime() - last * DAY_MS) {
        // The last reminder is never skipped: if its day passed unsent, the date moves.
        const fixed = now >= due ? new Date(now.getTime() + last * DAY_MS) : due;
        await this.remind(user, reason, fixed, now);
        await this.save(user.id, fixed, last, reason);
      }
      return;
    }
    if (now >= due) {
      await this.deleteProjects(user.id, reason);
    }
  }

  /** The projects a reason deletes: after a plan ends, all but the live one. */
  private affected(userId: string, reason: Reason): Promise<ProjectEntity[]> {
    return this.projects.find({
      where: {
        userId,
        deletedAt: IsNull(),
        ...(reason === 'plan_ended' ? { status: Not('PUBLISHED' as const) } : {}),
      },
      order: { createdAt: 'ASC' },
    });
  }

  private async remind(user: Candidate, reason: Reason, due: Date, now: Date): Promise<void> {
    const projects = await this.affected(user.id, reason);
    if (projects.length === 0) {
      return;
    }
    const { APP_URL } = this.config.get('core');
    const days = Math.max(1, Math.ceil((due.getTime() - now.getTime()) / DAY_MS));
    await this.mail.send({
      to: user.email,
      ...projectDeletionNoticeTemplate({
        reason,
        days,
        deleteOn: due.toLocaleDateString('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        }),
        projectNames: projects.map((project) => project.name),
        actionUrl: reason === 'plan_ended' ? `${APP_URL}/billing#plans` : APP_URL,
        exportUrl: `${APP_URL}/account`,
        codeLinks: projects.map((project) => ({
          name: project.name,
          url: `${APP_URL}/projects/${project.id}/code`,
        })),
      }),
    });
    this.logger.log(
      `retention.reminder userId=${user.id} reason=${reason} days=${days} due=${due.toISOString()}`,
    );
  }

  private async deleteProjects(userId: string, reason: Reason): Promise<void> {
    const projects = await this.affected(userId, reason);
    for (const project of projects) {
      // eslint-disable-next-line no-await-in-loop -- each takes its site offline and releases its domain
      await this.lifecycle.softDelete(project);
    }
    // The clock starts over: a project made later isn't deleted for an old plan end.
    await this.dataSource.query(
      `UPDATE users SET "planEndedAt" = NULL, "deletionDueAt" = NULL, "deletionNoticeDays" = NULL,
              "deletionReason" = NULL WHERE id = $1`,
      [userId],
    );
    this.logger.warn(
      `retention.deleted userId=${userId} reason=${reason} projects=${projects.length}`,
    );
  }

  private async save(
    userId: string,
    due: Date | null,
    days: number | null,
    reason: Reason | null,
  ): Promise<void> {
    await this.dataSource.query(
      `UPDATE users SET "deletionDueAt" = $2, "deletionNoticeDays" = $3, "deletionReason" = $4 WHERE id = $1`,
      [userId, due, days, reason],
    );
  }
}
