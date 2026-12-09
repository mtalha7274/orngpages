import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * docs/EXPERIENCE-PLAN.md: guests (U1.4), lead replies, reviews and follow-ups (U7.1, U7.2, U7.7), spam (U8.11),
 * lead alerts (U8.4), the weekly email (U5.4), the closed-today banner (U8.2), the leads link (U8.10), visit
 * counts (U5.2) and push subscriptions (U5.3).
 */
export class Experience1758000000016 implements MigrationInterface {
  name = 'Experience1758000000016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "guestAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `CREATE INDEX "IDX_users_guest" ON "users" ("guestAt") WHERE "guestAt" IS NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "leadAlerts" jsonb`);
    await queryRunner.query(`ALTER TABLE "users" ADD "weeklyEmail" boolean NOT NULL DEFAULT true`);
    await queryRunner.query(`ALTER TABLE "users" ADD "weeklyEmailSentAt" TIMESTAMP WITH TIME ZONE`);

    await queryRunner.query(`ALTER TABLE "projects" ADD "closedNotice" jsonb`);
    await queryRunner.query(`ALTER TABLE "projects" ADD "leadsShareToken" text`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_projects_leads_share_token" ON "projects" ("leadsShareToken") WHERE "leadsShareToken" IS NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "projects" ADD "autoReply" jsonb`);
    await queryRunner.query(`ALTER TABLE "projects" ADD "reviewUrl" text`);

    await queryRunner.query(`ALTER TABLE "contacts" ADD "replyDraft" text`);
    await queryRunner.query(`ALTER TABLE "contacts" ADD "repliedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "contacts" ADD "spamAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `ALTER TABLE "contacts" ADD "reviewRequestedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(`ALTER TABLE "contacts" ADD "nudgedAt" TIMESTAMP WITH TIME ZONE`);

    await queryRunner.query(`
      CREATE TABLE "site_visits" (
        "projectId" uuid NOT NULL,
        "day" date NOT NULL,
        "path" text NOT NULL,
        "visits" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_site_visits" PRIMARY KEY ("projectId", "day", "path"),
        CONSTRAINT "FK_site_visits_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`);

    await queryRunner.query(`
      CREATE TABLE "push_subscriptions" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "userId" uuid NOT NULL,
        "endpoint" text NOT NULL,
        "p256dh" text NOT NULL,
        "auth" text NOT NULL,
        CONSTRAINT "PK_push_subscriptions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_push_subscriptions_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_push_subscriptions_endpoint" ON "push_subscriptions" ("endpoint")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_push_subscriptions_user" ON "push_subscriptions" ("userId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "push_subscriptions"`);
    await queryRunner.query(`DROP TABLE "site_visits"`);
    for (const column of ['nudgedAt', 'reviewRequestedAt', 'spamAt', 'repliedAt', 'replyDraft']) {
      // eslint-disable-next-line no-await-in-loop
      await queryRunner.query(`ALTER TABLE "contacts" DROP COLUMN "${column}"`);
    }
    await queryRunner.query(`DROP INDEX "IDX_projects_leads_share_token"`);
    for (const column of ['reviewUrl', 'autoReply', 'leadsShareToken', 'closedNotice']) {
      // eslint-disable-next-line no-await-in-loop
      await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "${column}"`);
    }
    await queryRunner.query(`DROP INDEX "IDX_users_guest"`);
    for (const column of ['weeklyEmailSentAt', 'weeklyEmail', 'leadAlerts', 'guestAt']) {
      // eslint-disable-next-line no-await-in-loop
      await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "${column}"`);
    }
  }
}
