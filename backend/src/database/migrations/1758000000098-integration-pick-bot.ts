import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-CONNECT-PLAN OC2.13: `pick_bot` joins the connection's statuses. A key that reaches several bots waits for
 * the owner to pick one (OC2.3); the check from migration 059 refused that state, so connecting an OrngBot account with
 * several bots failed.
 */
export class IntegrationPickBot1758000000098 implements MigrationInterface {
  name = 'IntegrationPickBot1758000000098';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_integrations" DROP CONSTRAINT "CHK_project_integrations_status"`,
    );
    await runner.query(
      `ALTER TABLE "project_integrations" ADD CONSTRAINT "CHK_project_integrations_status"
         CHECK ("status" IN ('ok', 'key_invalid', 'bot_gone', 'error', 'pick_bot'))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_integrations" DROP CONSTRAINT "CHK_project_integrations_status"`,
    );
    await runner.query(
      `UPDATE "project_integrations" SET "status" = 'error' WHERE "status" = 'pick_bot'`,
    );
    await runner.query(
      `ALTER TABLE "project_integrations" ADD CONSTRAINT "CHK_project_integrations_status"
         CHECK ("status" IN ('ok', 'key_invalid', 'bot_gone', 'error'))`,
    );
  }
}
