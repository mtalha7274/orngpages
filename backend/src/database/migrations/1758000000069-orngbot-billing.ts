import { MigrationInterface, QueryRunner } from 'typeorm';

/** BOT_SWITCH_ON_CREDITS (200) in micro-dollars. A migration keeps its own number: the constant may change later. */
const SWITCH_ON_MICROS = 2_000_000;

/**
 * ORNGBOT-PRICING-PLAN BP2: OrngBot's own plans and credits.
 *
 * - `subscriptions.product` (`pages`, `bot`): an account may have one subscription per product. Existing rows are
 *   OrngPages'. The old one-per-account key (a unique constraint and a unique index from the first schema) goes.
 * - `subscriptions.customBots`: a Custom OrngBot plan's bots; `pendingKeepBotIds`: the bots kept on a downgrade.
 * - `credit_ledger.wallet` (`pages`, `bot`): every movement says whose credits it moved. Existing rows are OrngPages'.
 * - `bot_wallets`: OrngBot's balances per account (OrngPages' stay on `users`).
 * - `assistant_partner_keys.billing`: who pays a partner bot's answers (BP0.1). `owner_pages`: the owner's OrngPages
 *   credits (OrngPages' own key, the only partner key so far); `partner`: the partner's own OrngBot credits.
 * - `assistant_bots.planPausedAt` (over the plan's bots after a downgrade, BP0.8) and `hideBadge` (Growth and up).
 * - BP0.9: every account that has a bot of its own gets 200 OrngBot credits once, as its welcome credits; their
 *   answers come from OrngBot credits from now on.
 */
export class OrngbotBilling1758000000069 implements MigrationInterface {
  name = 'OrngbotBilling1758000000069';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "subscriptions" ADD "product" text NOT NULL DEFAULT 'pages'`);
    await runner.query(
      `ALTER TABLE "subscriptions" ADD CONSTRAINT "CHK_subscriptions_product" CHECK ("product" IN ('pages', 'bot'))`,
    );
    await runner.query(`ALTER TABLE "subscriptions" ADD "customBots" integer`);
    // BP0.8: the bots the owner chose to keep when a downgrade applies (OrngPages' rows use pendingKeepProjectIds).
    await runner.query(`ALTER TABLE "subscriptions" ADD "pendingKeepBotIds" jsonb`);
    await runner.query(
      `ALTER TABLE "subscriptions" DROP CONSTRAINT IF EXISTS "REL_fbdba4e2ac694cf8c9cecf4dc8"`,
    );
    await runner.query(`DROP INDEX IF EXISTS "IDX_fbdba4e2ac694cf8c9cecf4dc8"`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_subscriptions_user_product" ON "subscriptions" ("userId", "product")`,
    );

    await runner.query(`ALTER TABLE "credit_ledger" ADD "wallet" text NOT NULL DEFAULT 'pages'`);
    await runner.query(
      `ALTER TABLE "credit_ledger" ADD CONSTRAINT "CHK_credit_ledger_wallet" CHECK ("wallet" IN ('pages', 'bot'))`,
    );
    await runner.query(
      `CREATE INDEX "IDX_credit_ledger_user_wallet" ON "credit_ledger" ("userId", "wallet", "createdAt")`,
    );

    await runner.query(
      `CREATE TABLE "bot_wallets" (
        "userId" uuid NOT NULL,
        "subscription" bigint NOT NULL DEFAULT 0,
        "welcome" bigint NOT NULL DEFAULT 0,
        "pack" bigint NOT NULL DEFAULT 0,
        "debt" bigint NOT NULL DEFAULT 0,
        "refillsAt" TIMESTAMP WITH TIME ZONE,
        "welcomeCreditsAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_bot_wallets" PRIMARY KEY ("userId"),
        CONSTRAINT "FK_bot_wallets_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_bot_wallets_balances" CHECK ("subscription" >= 0 AND "welcome" >= 0 AND "pack" >= 0 AND "debt" >= 0)
      )`,
    );

    await runner.query(
      `ALTER TABLE "assistant_partner_keys" ADD "billing" text NOT NULL DEFAULT 'partner'`,
    );
    await runner.query(
      `ALTER TABLE "assistant_partner_keys" ADD CONSTRAINT "CHK_assistant_partner_keys_billing"
         CHECK ("billing" IN ('partner', 'owner_pages'))`,
    );
    // The only partner key so far is OrngPages' own (ORNGBOT-PARTNER-PLAN PK6.2).
    await runner.query(`UPDATE "assistant_partner_keys" SET "billing" = 'owner_pages'`);

    await runner.query(`ALTER TABLE "assistant_bots" ADD "planPausedAt" TIMESTAMP WITH TIME ZONE`);
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD "hideBadge" boolean NOT NULL DEFAULT false`,
    );

    // BP0.9: the accounts with a bot of their own get their OrngBot credits.
    await runner.query(
      `INSERT INTO "bot_wallets" ("userId", "welcome", "welcomeCreditsAt")
       SELECT DISTINCT b."userId", ${SWITCH_ON_MICROS}, now()
         FROM "assistant_bots" b WHERE b."partnerKeyId" IS NULL
       ON CONFLICT ("userId") DO NOTHING`,
    );
    await runner.query(
      `INSERT INTO "credit_ledger" ("id", "userId", "delta", "bucket", "kind", "paymentRef", "note", "wallet", "createdAt")
       SELECT gen_random_uuid(), w."userId", ${SWITCH_ON_MICROS}, 'welcome', 'grant',
              'bot_switch_on:' || w."userId", 'OrngBot credits on switch-on (BP0.9)', 'bot', now()
         FROM "bot_wallets" w`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DELETE FROM "credit_ledger" WHERE "wallet" = 'bot'`);
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "hideBadge"`);
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "planPausedAt"`);
    await runner.query(
      `ALTER TABLE "assistant_partner_keys" DROP CONSTRAINT "CHK_assistant_partner_keys_billing"`,
    );
    await runner.query(`ALTER TABLE "assistant_partner_keys" DROP COLUMN "billing"`);
    await runner.query(`DROP TABLE "bot_wallets"`);
    await runner.query(`DROP INDEX "IDX_credit_ledger_user_wallet"`);
    await runner.query(`ALTER TABLE "credit_ledger" DROP CONSTRAINT "CHK_credit_ledger_wallet"`);
    await runner.query(`ALTER TABLE "credit_ledger" DROP COLUMN "wallet"`);
    await runner.query(`DELETE FROM "subscriptions" WHERE "product" = 'bot'`);
    await runner.query(`DROP INDEX "UQ_subscriptions_user_product"`);
    await runner.query(
      `CREATE UNIQUE INDEX "IDX_fbdba4e2ac694cf8c9cecf4dc8" ON "subscriptions" ("userId")`,
    );
    await runner.query(`ALTER TABLE "subscriptions" DROP COLUMN "pendingKeepBotIds"`);
    await runner.query(`ALTER TABLE "subscriptions" DROP COLUMN "customBots"`);
    await runner.query(`ALTER TABLE "subscriptions" DROP CONSTRAINT "CHK_subscriptions_product"`);
    await runner.query(`ALTER TABLE "subscriptions" DROP COLUMN "product"`);
  }
}
