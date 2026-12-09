import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * RE-ENGAGEMENT-PLAN RE0/RE9: the emails we send to bring owners back (automatic reminders and personal emails from
 * the admin), and the owner's choice to stop the automatic ones.
 */
export class Engagement1758000000054 implements MigrationInterface {
  name = 'Engagement1758000000054';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "engagement_sends" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "userId" uuid NOT NULL,
        "projectId" uuid,
        "rule" text NOT NULL,
        "step" integer NOT NULL DEFAULT 1,
        "key" text NOT NULL,
        "holdout" boolean NOT NULL DEFAULT false,
        "subject" text NOT NULL,
        "body" text,
        "fromName" text,
        "sentBy" text,
        "targetUrl" text,
        "token" text NOT NULL,
        "sentAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "clickedAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_engagement_sends" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_engagement_sends_key" UNIQUE ("key"),
        CONSTRAINT "UQ_engagement_sends_token" UNIQUE ("token"),
        CONSTRAINT "CHK_engagement_sends_rule"
          CHECK ("rule" IN ('re1', 're2', 're3', 're4', 're5', 're6', 'admin')),
        CONSTRAINT "FK_engagement_sends_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_engagement_sends_project"
          FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL
      )`);
    await runner.query(
      `CREATE INDEX "IDX_engagement_sends_user_sent" ON "engagement_sends" ("userId", "sentAt")`,
    );
    await runner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "engagementOptOutAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "engagementOptOutAt"`);
    await runner.query(`DROP TABLE "engagement_sends"`);
  }
}
