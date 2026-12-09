import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-APP-PLAN BA14: the popup uses OrngBot's own colors unless the owner picks theirs. `accentColor` becomes
 * optional (null: OrngBot's colors), and bots still on the old default blue move to OrngBot's colors.
 */
export class AssistantBrandColors1758000000056 implements MigrationInterface {
  name = 'AssistantBrandColors1758000000056';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" ALTER COLUMN "accentColor" DROP NOT NULL`);
    await runner.query(
      `UPDATE "assistant_bots" SET "accentColor" = NULL WHERE lower("accentColor") = '#1f6feb'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE "assistant_bots" SET "accentColor" = '#1f6feb' WHERE "accentColor" IS NULL`,
    );
    await runner.query(`ALTER TABLE "assistant_bots" ALTER COLUMN "accentColor" SET NOT NULL`);
  }
}
