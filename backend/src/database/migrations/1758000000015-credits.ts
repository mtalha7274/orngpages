import { MigrationInterface, QueryRunner } from 'typeorm';

/** docs/PRICING-PLAN.md P1.2-P1.4: the credit ledger, cached balances, plans on subscriptions, and each run's price. */
export class Credits1758000000015 implements MigrationInterface {
  name = 'Credits1758000000015';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "credit_ledger" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "userId" uuid NOT NULL,
        "delta" integer NOT NULL,
        "bucket" text NOT NULL,
        "kind" text NOT NULL,
        "runId" uuid,
        "stripeRef" text,
        "expiresAt" TIMESTAMP WITH TIME ZONE,
        "note" text,
        CONSTRAINT "PK_credit_ledger" PRIMARY KEY ("id"),
        CONSTRAINT "FK_credit_ledger_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_credit_ledger_user_created" ON "credit_ledger" ("userId", "createdAt")`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_credit_ledger_run" ON "credit_ledger" ("runId")`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "credit_ledger_kind_stripe_ref" ON "credit_ledger" ("kind", "stripeRef") WHERE "stripeRef" IS NOT NULL`,
    );

    await queryRunner.query(`ALTER TABLE "users" ADD "creditsMonthly" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsBought" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsRefillsAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "users" ADD "welcomeCreditsAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "users" ADD "autoTopUp" jsonb`);

    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD "plan" text NOT NULL DEFAULT 'starter'`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD "interval" text NOT NULL DEFAULT 'month'`,
    );
    await queryRunner.query(`ALTER TABLE "subscriptions" ADD "customLiveSites" integer`);
    await queryRunner.query(`ALTER TABLE "subscriptions" ADD "customMonthlyCredits" integer`);

    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "creditAction" text`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "credits" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "creditStatus" text`);
    await queryRunner.query(
      `CREATE INDEX "IDX_agent_runs_user_queued" ON "agent_runs" ("userId", "queuedAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_agent_runs_user_queued"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "creditStatus"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "credits"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "creditAction"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "customMonthlyCredits"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "customLiveSites"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "interval"`);
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "plan"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "autoTopUp"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "welcomeCreditsAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsRefillsAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsBought"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsMonthly"`);
    await queryRunner.query(`DROP TABLE "credit_ledger"`);
  }
}
