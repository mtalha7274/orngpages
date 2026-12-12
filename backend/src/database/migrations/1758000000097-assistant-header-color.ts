import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The popup's look, a step further:
 * - `assistant_bots."headerColor"`: the top bar in a colour of its own; null keeps it white, as before.
 * - `assistant_bots."launcherShape"`: the button as a circle (as before) or a square with round corners.
 * - The logo is now its own button choice (`launcherIcon = 'logo'`); `auto` no longer shows it. Bots whose button
 *   showed their logo (`auto`, a logo and their own colour) move to `logo`, so nothing changes for their visitors.
 */
export class AssistantHeaderColor1758000000097 implements MigrationInterface {
  name = 'AssistantHeaderColor1758000000097';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" ADD COLUMN IF NOT EXISTS "headerColor" text`);
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD COLUMN IF NOT EXISTS "launcherShape" text NOT NULL DEFAULT 'circle'`,
    );
    await runner.query(
      `UPDATE "assistant_bots" SET "launcherIcon" = 'logo'
       WHERE "launcherIcon" = 'auto' AND "logoVersion" IS NOT NULL AND "accentColor" IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE "assistant_bots" SET "launcherIcon" = 'auto' WHERE "launcherIcon" = 'logo'`,
    );
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "launcherShape"`);
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "headerColor"`);
  }
}
