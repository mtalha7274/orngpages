import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * docs/archive/ADMIN-PLAN.md: the admin audit log (A1.3), suspended accounts (A3.3), free plans given by the team (A3.4),
 * the per-user daily AI cap (A3.6) and "Open as user" sessions (A4).
 */
export class Admin1758000000019 implements MigrationInterface {
  name = 'Admin1758000000019';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "admin_actions" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "action" text NOT NULL,
        "targetType" text NOT NULL,
        "targetId" text,
        "reason" text,
        "before" jsonb,
        "after" jsonb,
        "ip" text,
        CONSTRAINT "PK_admin_actions" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_actions_created" ON "admin_actions" ("createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_actions_target" ON "admin_actions" ("targetId")`,
    );

    // The admin's per-site AI cost.
    await queryRunner.query(
      `CREATE INDEX "IDX_ai_usages_project_created" ON "ai_usages" ("projectId", "createdAt")`,
    );

    await queryRunner.query(`ALTER TABLE "users" ADD "suspendedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "users" ADD "aiDailyCostLimitUsd" numeric(10,2)`);

    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD "source" text NOT NULL DEFAULT 'stripe'`,
    );
    await queryRunner.query(`ALTER TABLE "subscriptions" ADD "endsAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ALTER COLUMN "stripeSubscriptionId" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ALTER COLUMN "stripePriceId" DROP NOT NULL`,
    );

    await queryRunner.query(`ALTER TABLE "refresh_tokens" ADD "impersonationId" uuid`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "impersonationId" uuid`);

    await queryRunner.query(
      `ALTER TYPE "public"."projects_unpublishreason_enum" ADD VALUE IF NOT EXISTS 'SUSPENDED'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "projects" SET "unpublishReason" = 'TAKEDOWN' WHERE "unpublishReason" = 'SUSPENDED'`,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."projects_unpublishreason_enum_old" AS ENUM('OWNER', 'SUBSCRIPTION_ENDED', 'TAKEDOWN')`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ALTER COLUMN "unpublishReason" TYPE "public"."projects_unpublishreason_enum_old" USING "unpublishReason"::"text"::"public"."projects_unpublishreason_enum_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."projects_unpublishreason_enum"`);
    await queryRunner.query(
      `ALTER TYPE "public"."projects_unpublishreason_enum_old" RENAME TO "projects_unpublishreason_enum"`,
    );

    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "impersonationId"`);
    await queryRunner.query(`ALTER TABLE "refresh_tokens" DROP COLUMN "impersonationId"`);

    await queryRunner.query(`DELETE FROM "subscriptions" WHERE "source" = 'manual'`);
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ALTER COLUMN "stripePriceId" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ALTER COLUMN "stripeSubscriptionId" SET NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "endsAt"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "source"`);

    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "aiDailyCostLimitUsd"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "suspendedAt"`);
    await queryRunner.query(`DROP INDEX "IDX_ai_usages_project_created"`);

    await queryRunner.query(`DROP TABLE "admin_actions"`);
  }
}
