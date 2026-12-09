import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { appSafetyCeiling } from '@repo/shared/plans';
import type { DataSource } from 'typeorm';
import { EntitlementService } from '../../plans/entitlement.service';
import { AppConfigService } from '../../config/app-config.service';
import type { MailTransport } from '../../mail/mail-transport';
import { MAIL_TRANSPORT } from '../../mail/mail.tokens';
import { ceilingAlertTemplate } from '../../mail/templates/allowance-emails';
import { AppDbService } from '../app-db.service';
import { AllowanceNoticesService } from './allowance-notices.service';
import {
  countAccounts,
  countRecords,
  formatAllowanceBytes,
  ownerUsage,
} from './app-allowance.service';
import { hasPlanLimits, ownerAllowance } from '../../plans/install-limits';

interface ProjectRow {
  id: string;
  userId: string;
  name: string;
  ownerEmail: string;
  appCeilingAt: Date | null;
  appCeilingAlertedAt: Date | null;
}

const DAY_MS = 24 * 60 * 60_000;
const formatCount = (n: number) => n.toLocaleString('en-US');

/**
 * Hourly, over every published project (and any still marked at a ceiling):
 * - OFFER-PLAN OF6.4: a live app at a safety ceiling (records 5×, users 2× its allowance) is marked for the admin
 *   (`projects."appCeilingAt"`, cleared once it's under again), and `ADMIN_EMAIL` hears at most once a day. The owner
 *   isn't told. The ceiling itself is enforced on each write (`assertRecordRoom`, `assertSignupRoom`).
 * - OF3.4 / UP0.2: the owner's 80% / 100% warnings for the account's records, users and storage (all projects).
 *   Emails are warned about by `EmailMeteringService`.
 */
@Injectable()
export class LimitChecksService {
  private readonly logger = new Logger(LimitChecksService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly db: AppDbService,
    private readonly entitlements: EntitlementService,
    private readonly notices: AllowanceNoticesService,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly config: AppConfigService,
  ) {}

  async run(): Promise<void> {
    const projects = await this.dataSource.query<ProjectRow[]>(
      `SELECT p.id, p."userId", p.name, u.email AS "ownerEmail", p."appCeilingAt", p."appCeilingAlertedAt"
         FROM projects p JOIN users u ON u.id = p."userId"
        WHERE p."deletedAt" IS NULL AND (p.status = 'PUBLISHED' OR p."appCeilingAt" IS NOT NULL)`,
    );
    const accountsChecked = new Set<string>();
    for (const project of projects) {
      try {
        // eslint-disable-next-line no-await-in-loop -- one project at a time, each its own app scope
        await this.check(project, accountsChecked);
      } catch (error) {
        this.logger.error(
          `allowance.check_failed projectId=${project.id} error=${error instanceof Error ? error.stack : String(error)}`,
        );
      }
    }
  }

  /** The project's safety ceilings, then (once per owner) the account's pools against its plan (UP0.2). */
  private async check(project: ProjectRow, accountsChecked: Set<string>): Promise<void> {
    const plan = await this.entitlements.currentPlan(project.userId);
    const allowance = ownerAllowance(this.config, 'live', plan);
    const ceiling = appSafetyCeiling(allowance);
    const { records, accounts } = await this.db.withDataScope(project.id, 'live', async (s) => ({
      records: await countRecords(s),
      accounts: await countAccounts(s),
    }));
    const kind =
      records >= ceiling.records ? 'records' : accounts >= ceiling.accounts ? 'accounts' : null;
    await this.updateCeiling(
      project,
      kind,
      kind === 'records' ? records : accounts,
      kind === 'records' ? ceiling.records : ceiling.accounts,
    );

    // OS1.4: the account notices talk about the plan's pools; a single-owner install has none.
    if (accountsChecked.has(project.userId) || !hasPlanLimits(this.config)) {
      return;
    }
    accountsChecked.add(project.userId);
    const used = await this.db.withDataScope(project.id, 'live', async (s) => ({
      records: await ownerUsage(s, 'records'),
      accounts: await ownerUsage(s, 'accounts'),
      storage: await ownerUsage(s, 'storageBytes'),
    }));
    const cloud = `${this.config.get('core').APP_URL}/projects/${project.id}`;
    await this.notices.update(
      project.userId,
      'account',
      'records',
      used.records,
      allowance.records,
      {
        projectName: null,
        used: formatCount(used.records),
        limit: formatCount(allowance.records),
        url: `${cloud}/database`,
      },
    );
    await this.notices.update(
      project.userId,
      'account',
      'accounts',
      used.accounts,
      allowance.accounts,
      {
        projectName: null,
        used: formatCount(used.accounts),
        limit: formatCount(allowance.accounts),
        url: `${cloud}/users`,
      },
    );
    await this.notices.update(
      project.userId,
      'storage',
      'storage',
      used.storage,
      allowance.storageBytes,
      {
        projectName: null,
        used: formatAllowanceBytes(used.storage),
        limit: formatAllowanceBytes(allowance.storageBytes),
        url: `${cloud}/files`,
      },
    );
  }

  private async updateCeiling(
    project: ProjectRow,
    kind: 'records' | 'accounts' | null,
    count: number,
    ceiling: number,
  ): Promise<void> {
    if (kind === null) {
      if (project.appCeilingAt) {
        await this.dataSource.query(
          `UPDATE projects SET "appCeilingAt" = NULL, "appCeilingKind" = NULL WHERE id = $1`,
          [project.id],
        );
      }
      return;
    }
    await this.dataSource.query(
      `UPDATE projects SET "appCeilingAt" = COALESCE("appCeilingAt", now()), "appCeilingKind" = $2 WHERE id = $1`,
      [project.id, kind],
    );
    this.logger.warn(
      `allowance.ceiling projectId=${project.id} kind=${kind} count=${count} ceiling=${ceiling}`,
    );
    const alertedAt = project.appCeilingAlertedAt?.getTime() ?? 0;
    if (Date.now() - alertedAt < DAY_MS) {
      return;
    }
    const { ADMIN_EMAIL, ADMIN_URL } = this.config.get('admin');
    if (ADMIN_EMAIL) {
      await this.mail.send({
        to: ADMIN_EMAIL,
        ...ceilingAlertTemplate({
          projectName: project.name,
          projectId: project.id,
          ownerEmail: project.ownerEmail,
          kind,
          count,
          ceiling,
          adminUrl: `${ADMIN_URL}/sites/${project.id}`,
        }),
      });
    }
    await this.dataSource.query(`UPDATE projects SET "appCeilingAlertedAt" = now() WHERE id = $1`, [
      project.id,
    ]);
  }
}
