import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SECURITY-FIXES-PLAN SF8.3: the answers a visitor who passed the human check may get from a bot, a minute and a day,
 * which the owner may change (5 to 60, 50 to 5,000; the app checks the range). SF9.3: an optional privacy page for
 * the popup's message form. Every bot starts on the defaults with no privacy page. Additive.
 */
export class AssistantVisitorLimits1758000000063 implements MigrationInterface {
  name = 'AssistantVisitorLimits1758000000063';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD "verifiedPerMinute" integer NOT NULL DEFAULT 15`,
    );
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD "verifiedPerDay" integer NOT NULL DEFAULT 500`,
    );
    await runner.query(`ALTER TABLE "assistant_bots" ADD "privacyUrl" text`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "privacyUrl"`);
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "verifiedPerDay"`);
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "verifiedPerMinute"`);
  }
}
