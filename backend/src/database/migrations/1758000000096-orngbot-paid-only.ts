import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-ONBOARDING-PLAN (hosted) BO1.1: OrngBot has paid plans only.
 * - `bot_wallets."freeUntil"`: an account that used OrngBot Free keeps its bots answering until then (BO0.3: 14 days
 *   from this migration). Rows are made for accounts with an own bot and no wallet yet, so every such account gets it;
 *   an account whose OrngBot plan is in force gets it too, which changes nothing while the plan lasts.
 * - `bot_wallets."setupNotices"`: the setup reminders sent so far to an account that never had a plan (BO0.2).
 * - `bot_wallets."onboarding"`: the answers to the first questions (what the bot does first, how they heard of us,
 *   their size), for our own numbers; null when skipped.
 * - `assistant_bots."launcherIcon"`: the popup button's icon (BO0.8); `auto` is the behaviour before it.
 */
export class OrngBotPaidOnly1758000000096 implements MigrationInterface {
  name = 'OrngBotPaidOnly1758000000096';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE "bot_wallets"
        ADD COLUMN "freeUntil" timestamptz,
        ADD COLUMN "setupNotices" smallint NOT NULL DEFAULT 0,
        ADD COLUMN "onboarding" jsonb`);
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD COLUMN "launcherIcon" text NOT NULL DEFAULT 'auto'`,
    );
    await runner.query(`
      INSERT INTO "bot_wallets" ("userId")
      SELECT DISTINCT b."userId" FROM "assistant_bots" b
       WHERE b."partnerKeyId" IS NULL
      ON CONFLICT ("userId") DO NOTHING`);
    await runner.query(`
      UPDATE "bot_wallets" w SET "freeUntil" = now() + interval '14 days'
       WHERE EXISTS (SELECT 1 FROM "assistant_bots" b
                      WHERE b."userId" = w."userId" AND b."partnerKeyId" IS NULL)`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "launcherIcon"`);
    await runner.query(`
      ALTER TABLE "bot_wallets"
        DROP COLUMN "onboarding",
        DROP COLUMN "setupNotices",
        DROP COLUMN "freeUntil"`);
  }
}
