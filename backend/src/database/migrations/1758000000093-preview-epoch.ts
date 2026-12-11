import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TEAMS-PLAN TM1.2 (§9): the preview address is signed with the project's `previewEpoch`. Removing someone from the
 * project, or moving it to another account, adds one, so every address handed out before stops working at once
 * instead of when it expires (up to 13 hours). 0 signs as before, so today's addresses keep working.
 */
export class PreviewEpoch1758000000093 implements MigrationInterface {
  name = 'PreviewEpoch1758000000093';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "projects" ADD COLUMN "previewEpoch" integer NOT NULL DEFAULT 0`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "previewEpoch"`);
  }
}
