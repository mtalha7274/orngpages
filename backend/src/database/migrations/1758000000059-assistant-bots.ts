import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-APP-PLAN BA15.4: several bots per account, account keys and moving a bot.
 *
 * - `assistant_bots`: the one-bot-per-account index becomes a plain one (the limit is per plan, BA15.1).
 * - `assistant_api_keys`: keys belong to the account (`userId`); `botIds` limits one to chosen bots, null reaches
 *   every bot. Keys made so far become keys limited to their bot.
 * - `project_integrations`: the bot's id for API paths and the key's id, so the popup follows the key (17.5).
 * - `assistant_bot_transfers`: invitations to move a bot to another account (section 18).
 */
export class AssistantBots1758000000059 implements MigrationInterface {
  name = 'AssistantBots1758000000059';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX IF EXISTS "UQ_assistant_bots_user"`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_bots_user" ON "assistant_bots" ("userId", "createdAt")`,
    );

    await runner.query(`ALTER TABLE "assistant_api_keys" ADD "botIds" uuid[]`);
    await runner.query(`UPDATE "assistant_api_keys" SET "botIds" = ARRAY["botId"]`);
    await runner.query(
      `ALTER TABLE "assistant_api_keys" DROP CONSTRAINT IF EXISTS "FK_assistant_api_keys_bot"`,
    );
    await runner.query(`DROP INDEX IF EXISTS "IDX_assistant_api_keys_bot"`);
    await runner.query(`ALTER TABLE "assistant_api_keys" DROP COLUMN "botId"`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_api_keys_user" ON "assistant_api_keys" ("userId", "createdAt")`,
    );

    await runner.query(`ALTER TABLE "project_integrations" ADD "botId" text`);
    await runner.query(`ALTER TABLE "project_integrations" ADD "apiKeyId" uuid`);
    await runner.query(
      `ALTER TABLE "project_integrations" DROP CONSTRAINT "CHK_project_integrations_status"`,
    );
    await runner.query(
      `ALTER TABLE "project_integrations" ADD CONSTRAINT "CHK_project_integrations_status"
         CHECK ("status" IN ('ok', 'key_invalid', 'bot_gone', 'error'))`,
    );

    await runner.query(`
      CREATE TABLE "assistant_bot_transfers" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "botId" uuid NOT NULL,
        "senderId" uuid NOT NULL,
        "recipientEmail" text NOT NULL,
        "tokenHash" text NOT NULL,
        "expiresAt" timestamptz NOT NULL,
        "lastAttemptAt" timestamptz NOT NULL,
        "sentAt" timestamptz,
        "closedAt" timestamptz,
        "acceptedBy" uuid,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_bot_transfers" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_assistant_bot_transfers_token" UNIQUE ("tokenHash"),
        CONSTRAINT "FK_assistant_bot_transfers_bot"
          FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_assistant_bot_transfers_sender"
          FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_bot_transfers_open" ON "assistant_bot_transfers" ("botId")
         WHERE "closedAt" IS NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "assistant_bot_transfers"`);
    await runner.query(
      `ALTER TABLE "project_integrations" DROP CONSTRAINT "CHK_project_integrations_status"`,
    );
    await runner.query(
      `UPDATE "project_integrations" SET "status" = 'error' WHERE "status" = 'bot_gone'`,
    );
    await runner.query(
      `ALTER TABLE "project_integrations" ADD CONSTRAINT "CHK_project_integrations_status"
         CHECK ("status" IN ('ok', 'key_invalid', 'error'))`,
    );
    await runner.query(`ALTER TABLE "project_integrations" DROP COLUMN "apiKeyId"`);
    await runner.query(`ALTER TABLE "project_integrations" DROP COLUMN "botId"`);

    // Account keys can't go back to one bot each; keys limited to exactly one bot are kept, the rest removed.
    await runner.query(`DROP INDEX "IDX_assistant_api_keys_user"`);
    await runner.query(`ALTER TABLE "assistant_api_keys" ADD "botId" uuid`);
    await runner.query(
      `UPDATE "assistant_api_keys" SET "botId" = "botIds"[1] WHERE cardinality("botIds") = 1`,
    );
    await runner.query(`DELETE FROM "assistant_api_keys" WHERE "botId" IS NULL`);
    await runner.query(`ALTER TABLE "assistant_api_keys" ALTER COLUMN "botId" SET NOT NULL`);
    await runner.query(`ALTER TABLE "assistant_api_keys" DROP COLUMN "botIds"`);
    await runner.query(
      `ALTER TABLE "assistant_api_keys" ADD CONSTRAINT "FK_assistant_api_keys_bot"
         FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE`,
    );
    await runner.query(
      `CREATE INDEX "IDX_assistant_api_keys_bot" ON "assistant_api_keys" ("botId", "createdAt")`,
    );

    // A second bot per account can't survive the old rule; the oldest one stays.
    await runner.query(`
      DELETE FROM "assistant_bots" b USING "assistant_bots" older
       WHERE older."userId" = b."userId" AND older."createdAt" < b."createdAt"`);
    await runner.query(`DROP INDEX "IDX_assistant_bots_user"`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_bots_user" ON "assistant_bots" ("userId")`,
    );
  }
}
