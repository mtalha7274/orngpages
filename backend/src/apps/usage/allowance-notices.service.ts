import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { MailTransport } from '../../mail/mail-transport';
import { MAIL_TRANSPORT } from '../../mail/mail.tokens';
import {
  type AllowanceNoticeKind,
  allowanceWarningTemplate,
} from '../../mail/templates/allowance-emails';

/** Below this share of the allowance a warning is forgotten, so the next climb past 80% warns again. */
const RESET_SHARE = 0.7;

/**
 * OFFER-PLAN OF3.4: the owner hears by email once when an allowance passes 80%, and once when it's full (the chat
 * shows the same from the usage meters, `AllowanceNotice`). What was sent is kept per account, subject (a project id,
 * `storage`, or `emails:<month>`) and kind in `allowance_notices`.
 */
@Injectable()
export class AllowanceNoticesService {
  private readonly logger = new Logger(AllowanceNoticesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
  ) {}

  async update(
    userId: string,
    subject: string,
    kind: AllowanceNoticeKind,
    used: number,
    limit: number,
    email: { projectName: string | null; used: string; limit: string; url: string },
  ): Promise<void> {
    if (limit <= 0) {
      return;
    }
    const level = used >= limit ? 100 : used >= limit * 0.8 ? 80 : 0;
    const [row] = await this.dataSource.query<{ level: number }[]>(
      `SELECT level FROM allowance_notices WHERE "userId" = $1 AND subject = $2 AND kind = $3`,
      [userId, subject, kind],
    );
    const sent = row?.level ?? 0;
    if (level === 0) {
      if (row && used < limit * RESET_SHARE) {
        await this.dataSource.query(
          `DELETE FROM allowance_notices WHERE "userId" = $1 AND subject = $2 AND kind = $3`,
          [userId, subject, kind],
        );
      }
      return;
    }
    if (level <= sent) {
      return;
    }
    const [user] = await this.dataSource.query<{ email: string }[]>(
      `SELECT email FROM users WHERE id = $1`,
      [userId],
    );
    if (!user) {
      return;
    }
    await this.mail.send({
      to: user.email,
      ...allowanceWarningTemplate({ kind, level, ...email }),
    });
    await this.dataSource.query(
      `INSERT INTO allowance_notices ("userId", subject, kind, level) VALUES ($1, $2, $3, $4)
       ON CONFLICT ("userId", subject, kind) DO UPDATE SET level = EXCLUDED.level, "notifiedAt" = now()`,
      [userId, subject, kind, level],
    );
    this.logger.log(
      `allowance.notice userId=${userId} subject=${subject} kind=${kind} level=${level}`,
    );
  }
}
