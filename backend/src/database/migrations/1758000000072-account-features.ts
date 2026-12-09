import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CLONE-IMPORT-PLAN AF1.2, AF3.1: per-account features our team switches on (`users.features`, `ACCOUNT_FEATURES`).
 * The old app-features switch goes (on for everyone since migration 037; AF0.1), and so does `assistantEnabledAt`,
 * which gated nothing since the OrngBot app.
 */
export class AccountFeatures1758000000072 implements MigrationInterface {
  name = 'AccountFeatures1758000000072';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" ADD "features" text[] NOT NULL DEFAULT '{}'`);
    await runner.query(`ALTER TABLE "users" DROP COLUMN "appsEnabledAt"`);
    await runner.query(`ALTER TABLE "users" DROP COLUMN "assistantEnabledAt"`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" ADD "assistantEnabledAt" TIMESTAMP WITH TIME ZONE`);
    await runner.query(
      `ALTER TABLE "users" ADD "appsEnabledAt" TIMESTAMP WITH TIME ZONE DEFAULT now()`,
    );
    await runner.query(`UPDATE "users" SET "appsEnabledAt" = now()`);
    await runner.query(`ALTER TABLE "users" DROP COLUMN "features"`);
  }
}
