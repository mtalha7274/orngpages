import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  appEmailAllowance,
  appEmailGrace,
  creditsLabel,
  creditsToMicros,
  PLAN_LIMITS,
  type PlanId,
} from '@repo/shared/plans';
import type { DataSource } from 'typeorm';
import { EntitlementService } from '../../plans/entitlement.service';
import { AppConfigService } from '../../config/app-config.service';
import { Credits } from '../../edition/ports';
import { withTx } from '../../database/with-tx';
import type { MailTransport } from '../../mail/mail-transport';
import { MAIL_TRANSPORT } from '../../mail/mail.tokens';
import {
  emailDebtAlertTemplate,
  emailDebtTemplate,
  emailGraceTemplate,
} from '../../mail/templates/allowance-emails';
import { AllowanceNoticesService } from './allowance-notices.service';

interface MonthState {
  sent: number;
  charged: number;
  absorbed: number;
  debt: number;
  graceNoticeAt: Date | null;
  debtNoticeAt: Date | null;
  debtAlertAt: Date | null;
}

/** The first instant of the UTC month `offset` months from `date`'s. */
function monthStart(date: Date, offset = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1));
}

/**
 * OFFER-PLAN OF3.3 / OF5.7 / OF3.8: once a day, every account's app emails this month (`app_email_log`, live only)
 * against its plan's allowance. What's past it and not settled yet is paid from the balance (0.09 credits each);
 * with no credits left the first 20% more are on us (the grace), and the rest become email debt. Sign-in and order
 * emails never pause, so nothing here stops a send. The owner hears once when the grace starts and once when debt
 * starts; our team hears when an account's email debt passes a month of its plan's credits. Idempotent: each
 * account-month keeps what it has settled (`app_email_months`), so a second run only settles what's new. In the first
 * days of a month the previous month runs too, for its last emails.
 */
@Injectable()
export class EmailMeteringService {
  private readonly logger = new Logger(EmailMeteringService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly credits: Credits,
    private readonly entitlements: EntitlementService,
    private readonly notices: AllowanceNoticesService,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly config: AppConfigService,
  ) {}

  async run(now = new Date()): Promise<void> {
    const months =
      now.getUTCDate() <= 2 ? [monthStart(now, -1), monthStart(now)] : [monthStart(now)];
    for (const month of months) {
      // eslint-disable-next-line no-await-in-loop -- one month after the other
      const rows = await this.dataSource.query<{ userId: string; sent: number }[]>(
        `SELECT "userId", count(*)::int AS sent FROM app_email_log
          WHERE env = 'live' AND "createdAt" >= $1 AND "createdAt" < $2
          GROUP BY "userId"`,
        [month, monthStart(month, 1)],
      );
      for (const row of rows) {
        try {
          // eslint-disable-next-line no-await-in-loop -- accounts one at a time, each in its own transaction
          await this.meter(
            row.userId,
            month,
            row.sent,
            month.getTime() === monthStart(now).getTime(),
          );
        } catch (error) {
          this.logger.error(
            `app_email.meter_failed userId=${row.userId} error=${error instanceof Error ? error.stack : String(error)}`,
          );
        }
      }
    }
  }

  private async meter(userId: string, month: Date, sent: number, current: boolean): Promise<void> {
    const plan = await this.entitlements.currentPlan(userId);
    const allowance = appEmailAllowance(plan);
    const grace = appEmailGrace(plan);
    const monthLabel = month.toISOString().slice(0, 7);
    const { state, settled } = await withTx(this.dataSource, async (manager) => {
      await manager.query(
        `INSERT INTO app_email_months ("userId", month) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [userId, month],
      );
      const [row] = await manager.query<MonthState[]>(
        `SELECT sent, charged, absorbed, debt, "graceNoticeAt", "debtNoticeAt", "debtAlertAt"
           FROM app_email_months WHERE "userId" = $1 AND month = $2 FOR UPDATE`,
        [userId, month],
      );
      const before = row!;
      const pending =
        Math.max(0, sent - allowance) - before.charged - before.absorbed - before.debt;
      const result = await this.credits.settleAppEmails(manager, userId, {
        emails: pending,
        graceLeft: grace - before.absorbed,
        note: `app emails ${monthLabel}: ${Math.max(0, pending)} past the ${allowance.toLocaleString('en-US')} included`,
      });
      await manager.query(
        `UPDATE app_email_months
            SET sent = $3, charged = charged + $4, absorbed = absorbed + $5, debt = debt + $6, "updatedAt" = now()
          WHERE "userId" = $1 AND month = $2`,
        [userId, month, sent, result.charged, result.absorbed, result.debt],
      );
      return { state: before, settled: result };
    });

    const { APP_URL } = this.config.get('core');
    const billingUrl = `${APP_URL}/billing`;
    if (settled.absorbed > 0 && !state.graceNoticeAt) {
      await this.tell(userId, emailGraceTemplate({ grace, billingUrl }));
      await this.mark(userId, month, 'graceNoticeAt');
    }
    if (settled.debt > 0 && !state.debtNoticeAt) {
      await this.tell(userId, emailDebtTemplate({ billingUrl }));
      await this.mark(userId, month, 'debtNoticeAt');
    }
    if (current) {
      // OF3.4: 80% and 100% of this month's emails (the subject carries the month, so each month warns afresh).
      await this.notices.update(userId, `emails:${monthLabel}`, 'emails', sent, allowance, {
        projectName: null,
        used: sent.toLocaleString('en-US'),
        limit: allowance.toLocaleString('en-US'),
        url: billingUrl,
      });
    }
    if (settled.debt > 0 && !state.debtAlertAt) {
      await this.alertDebt(userId, month, plan);
    }
  }

  /** OF3.8: the account's email debt passed a month of its plan's credits. */
  private async alertDebt(userId: string, month: Date, plan: PlanId | null): Promise<void> {
    const [user] = await this.dataSource.query<{ email: string; emailDebt: string }[]>(
      `SELECT email, "creditsEmailDebt"::text AS "emailDebt" FROM users WHERE id = $1`,
      [userId],
    );
    const monthly = await this.monthlyCredits(userId, plan);
    if (!user || Number(user.emailDebt) <= creditsToMicros(monthly)) {
      return;
    }
    const { ADMIN_EMAIL, ADMIN_URL } = this.config.get('admin');
    this.logger.warn(
      `app_email.debt_alert userId=${userId} debtMicros=${user.emailDebt} monthlyCredits=${monthly}`,
    );
    if (ADMIN_EMAIL) {
      const rendered = emailDebtAlertTemplate({
        ownerEmail: user.email,
        debtCredits: creditsLabel(Number(user.emailDebt)),
        monthlyCredits: monthly,
        adminUrl: `${ADMIN_URL}/users?q=${encodeURIComponent(user.email)}`,
      });
      await this.mail.send({ to: ADMIN_EMAIL, ...rendered });
    }
    await this.mark(userId, month, 'debtAlertAt');
  }

  private async monthlyCredits(userId: string, plan: PlanId | null): Promise<number> {
    const [row] = await this.dataSource.query<{ custom: number | null }[]>(
      `SELECT "customMonthlyCredits" AS custom FROM subscriptions WHERE "userId" = $1 AND product = 'pages'`,
      [userId],
    );
    return row?.custom ?? PLAN_LIMITS[plan ?? 'starter'].monthlyCredits;
  }

  private async tell(
    userId: string,
    rendered: { subject: string; html: string; text: string },
  ): Promise<void> {
    const [user] = await this.dataSource.query<{ email: string }[]>(
      `SELECT email FROM users WHERE id = $1`,
      [userId],
    );
    if (user) {
      await this.mail.send({ to: user.email, ...rendered });
    }
  }

  private async mark(
    userId: string,
    month: Date,
    column: 'graceNoticeAt' | 'debtNoticeAt' | 'debtAlertAt',
  ): Promise<void> {
    await this.dataSource.query(
      `UPDATE app_email_months SET "${column}" = now() WHERE "userId" = $1 AND month = $2`,
      [userId, month],
    );
  }
}
