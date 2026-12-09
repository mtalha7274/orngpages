import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MCP-FIRST-PLAN MF1.1: site-wide switches set in the admin. Additive and empty: a missing row means the default, so
 * the builder's AI chat stays on for everyone until our team switches it off.
 */
export class PlatformSettings1758000000081 implements MigrationInterface {
  name = 'PlatformSettings1758000000081';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "platform_settings" (
        "key" text NOT NULL,
        "value" jsonb NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedBy" text,
        CONSTRAINT "PK_platform_settings" PRIMARY KEY ("key")
      )`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "platform_settings"`);
  }
}
