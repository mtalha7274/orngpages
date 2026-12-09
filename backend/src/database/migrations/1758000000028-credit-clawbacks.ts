import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PRICING-UPDATED-PLAN Z14.2: per purchase, how much refunds have taken back so far, so partial refunds add up and a
 * replayed webhook takes nothing twice (Lemon Squeezy sends no refund id, only the refunded total).
 */
export class CreditClawbacks1758000000028 implements MigrationInterface {
  name = 'CreditClawbacks1758000000028';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "credit_clawbacks" (
        "purchaseRef" text PRIMARY KEY,
        "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "grantedMicros" bigint NOT NULL DEFAULT 0,
        "clawedMicros" bigint NOT NULL DEFAULT 0,
        "takenMicros" bigint NOT NULL DEFAULT 0,
        "debtMicros" bigint NOT NULL DEFAULT 0,
        "waivedMicros" bigint NOT NULL DEFAULT 0,
        "refundedCents" integer NOT NULL,
        "totalCents" integer NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX "credit_clawbacks_user" ON "credit_clawbacks" ("userId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "credit_clawbacks"`);
  }
}
