import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PRICING-UPDATED-PLAN Z3: credits become micro-dollars (1 credit = $0.01 = 10,000 micros) in three buckets
 * (subscription, welcome, pack), and billing moves from Stripe to Lemon Squeezy (provider-neutral names).
 *
 * Balances convert 1:1 (Z0.1): 50 old credits become 50 new ones. Old monthly credits go to the subscription
 * bucket; old bought credits go to the welcome bucket up to the welcome credits the account was granted, the rest
 * to the pack bucket. The free first build (`freeBuildAt`) and auto top-up (`autoTopUp`) are gone.
 */
export class FractionalCreditsLemonSqueezy1758000000025 implements MigrationInterface {
  name = 'FractionalCreditsLemonSqueezy1758000000025';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // users: balances per bucket, in micros.
    await queryRunner.query(
      `ALTER TABLE "users" ADD "creditsSubscription" bigint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsWelcome" bigint NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsPack" bigint NOT NULL DEFAULT 0`);
    await queryRunner.query(
      `UPDATE "users" u SET
         "creditsSubscription" = GREATEST(u."creditsMonthly", 0)::bigint * 10000,
         "creditsWelcome" = LEAST(GREATEST(u."creditsBought", 0), COALESCE(w.granted, 0))::bigint * 10000,
         "creditsPack" = GREATEST(u."creditsBought" - COALESCE(w.granted, 0), 0)::bigint * 10000
       FROM (
         SELECT x."id", (
           SELECT SUM(l."delta") FROM "credit_ledger" l
           WHERE l."userId" = x."id" AND l."kind" = 'grant' AND l."bucket" = 'bought' AND l."note" = 'welcome'
         ) AS granted
         FROM "users" x
       ) w
       WHERE w."id" = u."id"`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsMonthly"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsBought"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "freeBuildAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "autoTopUp"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_ac93ff9e08de69839bde009193"`);
    await queryRunner.query(
      `ALTER TABLE "users" RENAME COLUMN "stripeCustomerId" TO "billingCustomerId"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "users_billing_customer_id" ON "users" ("billingCustomerId") WHERE "billingCustomerId" IS NOT NULL`,
    );

    // credit_ledger: micros, new buckets, provider-neutral reference.
    await queryRunner.query(
      `ALTER TABLE "credit_ledger" ALTER COLUMN "delta" TYPE bigint USING "delta"::bigint * 10000`,
    );
    await queryRunner.query(
      `UPDATE "credit_ledger" SET "bucket" = CASE
         WHEN "bucket" = 'monthly' THEN 'subscription'
         WHEN "note" = 'welcome' THEN 'welcome'
         ELSE 'pack' END`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "credit_ledger_kind_stripe_ref"`);
    await queryRunner.query(
      `ALTER TABLE "credit_ledger" RENAME COLUMN "stripeRef" TO "paymentRef"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "credit_ledger_kind_payment_ref" ON "credit_ledger" ("kind", "paymentRef") WHERE "paymentRef" IS NOT NULL`,
    );

    // agent_runs: what each run held, was charged and couldn't cover, in micros.
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "heldMicros" bigint NOT NULL DEFAULT 0`);
    await queryRunner.query(
      `ALTER TABLE "agent_runs" ADD "chargedMicros" bigint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_runs" ADD "overflowMicros" bigint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `UPDATE "agent_runs" SET "heldMicros" = "credits"::bigint * 10000,
         "chargedMicros" = CASE WHEN "creditStatus" = 'charged' THEN "credits"::bigint * 10000 ELSE 0 END`,
    );
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "credits"`);

    // subscriptions: Lemon Squeezy, deferred downgrades, monthly grants for yearly plans.
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_2b708d303a3196a61cc88d0893"`);
    await queryRunner.query(
      `ALTER TABLE "subscriptions" RENAME COLUMN "stripeSubscriptionId" TO "providerSubscriptionId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" RENAME COLUMN "stripePriceId" TO "providerVariantId"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "subscriptions_provider_subscription_id" ON "subscriptions" ("providerSubscriptionId")`,
    );
    await queryRunner.query(
      `UPDATE "subscriptions" SET "source" = 'paid' WHERE "source" = 'stripe'`,
    );
    await queryRunner.query(`ALTER TABLE "subscriptions" ALTER COLUMN "source" SET DEFAULT 'paid'`);
    await queryRunner.query(`ALTER TABLE "subscriptions" ADD "pendingPlan" text`);
    await queryRunner.query(`ALTER TABLE "subscriptions" ADD "pendingInterval" text`);
    await queryRunner.query(`ALTER TABLE "subscriptions" ADD "pendingKeepProjectIds" jsonb`);
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD "nextGrantAt" TIMESTAMP WITH TIME ZONE`,
    );

    // Webhook idempotency: Lemon Squeezy events have no id of their own (the key is name + body hash).
    await queryRunner.query(`DROP TABLE "stripe_events"`);
    await queryRunner.query(
      `CREATE TABLE "billing_events" ("id" character varying NOT NULL, "type" character varying NOT NULL, "processedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_billing_events" PRIMARY KEY ("id"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "billing_events"`);
    await queryRunner.query(
      `CREATE TABLE "stripe_events" ("id" character varying NOT NULL, "type" character varying NOT NULL, "processedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_stripe_events" PRIMARY KEY ("id"))`,
    );

    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "nextGrantAt"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "pendingKeepProjectIds"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "pendingInterval"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "pendingPlan"`);
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ALTER COLUMN "source" SET DEFAULT 'stripe'`,
    );
    await queryRunner.query(
      `UPDATE "subscriptions" SET "source" = 'stripe' WHERE "source" = 'paid'`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "subscriptions_provider_subscription_id"`);
    await queryRunner.query(
      `ALTER TABLE "subscriptions" RENAME COLUMN "providerVariantId" TO "stripePriceId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" RENAME COLUMN "providerSubscriptionId" TO "stripeSubscriptionId"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_2b708d303a3196a61cc88d0893" ON "subscriptions" ("stripeSubscriptionId")`,
    );

    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "credits" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(
      `UPDATE "agent_runs" SET "credits" = CEIL("heldMicros" / 10000.0)::int`,
    );
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "overflowMicros"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "chargedMicros"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "heldMicros"`);

    await queryRunner.query(`DROP INDEX IF EXISTS "credit_ledger_kind_payment_ref"`);
    await queryRunner.query(
      `ALTER TABLE "credit_ledger" RENAME COLUMN "paymentRef" TO "stripeRef"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "credit_ledger_kind_stripe_ref" ON "credit_ledger" ("kind", "stripeRef") WHERE "stripeRef" IS NOT NULL`,
    );
    await queryRunner.query(
      `UPDATE "credit_ledger" SET "bucket" = CASE WHEN "bucket" = 'subscription' THEN 'monthly' ELSE 'bought' END`,
    );
    await queryRunner.query(
      `ALTER TABLE "credit_ledger" ALTER COLUMN "delta" TYPE integer USING ROUND("delta" / 10000.0)::integer`,
    );

    await queryRunner.query(`DROP INDEX IF EXISTS "users_billing_customer_id"`);
    await queryRunner.query(
      `ALTER TABLE "users" RENAME COLUMN "billingCustomerId" TO "stripeCustomerId"`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_ac93ff9e08de69839bde009193" ON "users" ("stripeCustomerId") WHERE "stripeCustomerId" IS NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "autoTopUp" jsonb`);
    await queryRunner.query(`ALTER TABLE "users" ADD "freeBuildAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsMonthly" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsBought" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(
      `UPDATE "users" SET "creditsMonthly" = ROUND("creditsSubscription" / 10000.0)::int,
         "creditsBought" = ROUND(("creditsWelcome" + "creditsPack") / 10000.0)::int`,
    );
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsPack"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsWelcome"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsSubscription"`);
  }
}
