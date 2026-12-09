import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SECURITY-FIXES-PLAN SF1.8, SF2.2: the scam check's reviews, visitors' abuse reports, and each project's safety status
 * (`clear` until the check or our team says otherwise). Every project starts `clear`, and with `SAFETY_CHECK_MODE=off`
 * nothing reads or writes these, so publishing works as before. Additive.
 */
export class SafetyReviews1758000000064 implements MigrationInterface {
  name = 'SafetyReviews1758000000064';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" ADD "safetyStatus" text NOT NULL DEFAULT 'clear'`);
    await runner.query(
      `CREATE TABLE "safety_reviews" (
        "id" uuid NOT NULL,
        "projectId" uuid NOT NULL,
        "contentVersion" integer NOT NULL,
        "source" text NOT NULL DEFAULT 'publish',
        "mode" text NOT NULL,
        "verdict" text NOT NULL,
        "signals" jsonb NOT NULL DEFAULT '[]',
        "aiVerdict" text,
        "aiReason" text,
        "decision" text,
        "decidedBy" text,
        "decidedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_safety_reviews" PRIMARY KEY ("id"),
        CONSTRAINT "FK_safety_reviews_project"
          FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_safety_reviews_project" ON "safety_reviews" ("projectId", "createdAt")`,
    );
    await runner.query(
      `CREATE TABLE "abuse_reports" (
        "id" uuid NOT NULL,
        "host" text NOT NULL,
        "projectId" uuid,
        "reason" text NOT NULL,
        "details" text NOT NULL DEFAULT '',
        "email" text,
        "networkHash" text NOT NULL,
        "status" text NOT NULL DEFAULT 'open',
        "decidedBy" text,
        "decidedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_abuse_reports" PRIMARY KEY ("id"),
        CONSTRAINT "FK_abuse_reports_project"
          FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_abuse_reports_host" ON "abuse_reports" ("host", "createdAt")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_abuse_reports_status" ON "abuse_reports" ("status", "createdAt")`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "abuse_reports"`);
    await runner.query(`DROP TABLE "safety_reviews"`);
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "safetyStatus"`);
  }
}
