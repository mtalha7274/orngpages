import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-FEATURES-PLAN BF2.1: owner instructions, starter questions, source links, saved answers (a new source kind),
 * lead fields (phone and custom fields; a lead needs an email or a phone), the booking link and its clicks, proactive
 * opening, per-page rules, and webhooks with their recent deliveries. Additive, except `assistant_leads.email`, which
 * may now be empty when a phone is given.
 */
export class OrngbotFeatures1758000000077 implements MigrationInterface {
  name = 'OrngbotFeatures1758000000077';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE "assistant_bots"
        ADD COLUMN "instructions" text,
        ADD COLUMN "starters" text[] NOT NULL DEFAULT '{}',
        ADD COLUMN "showSources" boolean NOT NULL DEFAULT true,
        ADD COLUMN "leadForm" jsonb,
        ADD COLUMN "askForDetails" boolean NOT NULL DEFAULT true,
        ADD COLUMN "bookingUrl" text,
        ADD COLUMN "bookingLabel" text,
        ADD COLUMN "proactive" jsonb,
        ADD COLUMN "pageRules" jsonb NOT NULL DEFAULT '[]'`);

    await runner.query(
      `ALTER TABLE "assistant_messages" ADD COLUMN "links" jsonb NOT NULL DEFAULT '[]'`,
    );

    await runner.query(`
      ALTER TABLE "assistant_leads"
        ADD COLUMN "phone" text,
        ADD COLUMN "fields" jsonb,
        ALTER COLUMN "email" DROP NOT NULL,
        ADD CONSTRAINT "CHK_assistant_leads_reachable" CHECK ("email" IS NOT NULL OR "phone" IS NOT NULL)`);

    await runner.query(
      `ALTER TABLE "assistant_usage_daily" ADD COLUMN "bookingClicks" int NOT NULL DEFAULT 0`,
    );

    await runner.query(
      `ALTER TABLE "assistant_sources" DROP CONSTRAINT "CHK_assistant_sources_kind"`,
    );
    await runner.query(
      `ALTER TABLE "assistant_sources" ADD CONSTRAINT "CHK_assistant_sources_kind"
         CHECK ("kind" IN ('website', 'text', 'file', 'live', 'external', 'answer'))`,
    );

    await runner.query(`
      CREATE TABLE "assistant_webhooks" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "botId" uuid NOT NULL,
        "url" text NOT NULL,
        "events" text[] NOT NULL,
        "keyVersion" text NOT NULL,
        "iv" bytea NOT NULL,
        "ciphertext" bytea NOT NULL,
        "authTag" bytea NOT NULL,
        "secretHint" text NOT NULL,
        "disabledAt" timestamptz,
        "failures" int NOT NULL DEFAULT 0,
        "lastStatus" int,
        "lastAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_webhooks" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assistant_webhooks_bot"
          FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_webhooks_bot" ON "assistant_webhooks" ("botId", "createdAt")`,
    );

    await runner.query(`
      CREATE TABLE "assistant_webhook_deliveries" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "webhookId" uuid NOT NULL,
        "event" text NOT NULL,
        "status" int,
        "ok" boolean NOT NULL,
        "ms" int,
        "error" text,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_webhook_deliveries" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assistant_webhook_deliveries_webhook"
          FOREIGN KEY ("webhookId") REFERENCES "assistant_webhooks"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_webhook_deliveries_webhook"
         ON "assistant_webhook_deliveries" ("webhookId", "createdAt")`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE IF EXISTS "assistant_webhook_deliveries"`);
    await runner.query(`DROP TABLE IF EXISTS "assistant_webhooks"`);
    await runner.query(`DELETE FROM "assistant_sources" WHERE "kind" = 'answer'`);
    await runner.query(
      `ALTER TABLE "assistant_sources" DROP CONSTRAINT "CHK_assistant_sources_kind"`,
    );
    await runner.query(
      `ALTER TABLE "assistant_sources" ADD CONSTRAINT "CHK_assistant_sources_kind"
         CHECK ("kind" IN ('website', 'text', 'file', 'live', 'external'))`,
    );
    await runner.query(`ALTER TABLE "assistant_usage_daily" DROP COLUMN "bookingClicks"`);
    // Leads that left only a phone can't meet the old rule; they go with the column.
    await runner.query(`DELETE FROM "assistant_leads" WHERE "email" IS NULL`);
    await runner.query(`
      ALTER TABLE "assistant_leads"
        DROP CONSTRAINT "CHK_assistant_leads_reachable",
        ALTER COLUMN "email" SET NOT NULL,
        DROP COLUMN "fields",
        DROP COLUMN "phone"`);
    await runner.query(`ALTER TABLE "assistant_messages" DROP COLUMN "links"`);
    await runner.query(`
      ALTER TABLE "assistant_bots"
        DROP COLUMN "pageRules",
        DROP COLUMN "proactive",
        DROP COLUMN "bookingLabel",
        DROP COLUMN "bookingUrl",
        DROP COLUMN "askForDetails",
        DROP COLUMN "leadForm",
        DROP COLUMN "showSources",
        DROP COLUMN "starters",
        DROP COLUMN "instructions"`);
  }
}
