import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * APP-INTENT-PLAN AD7 (changed 2026-10-14): app features (data, the store, the App API) are on for every account, new
 * and existing. The flag stays as our team's off switch per account (admin → user → Turn off app features).
 */
export class AppsForEveryone1758000000037 implements MigrationInterface {
  name = 'AppsForEveryone1758000000037';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "appsEnabledAt" SET DEFAULT now()`);
    await queryRunner.query(
      `UPDATE "users" SET "appsEnabledAt" = now() WHERE "appsEnabledAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Who had it before can't be told apart; the default goes, the flags stay on.
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "appsEnabledAt" DROP DEFAULT`);
  }
}
