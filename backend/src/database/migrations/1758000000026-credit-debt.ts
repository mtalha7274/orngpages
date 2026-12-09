import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PRICING-UPDATED-PLAN Z11: a refunded or charged-back pack whose credits were already used leaves a debt, in
 * micro-dollars, that the next credits pay off first. `chargebackAt` flags the account in the admin.
 */
export class CreditDebt1758000000026 implements MigrationInterface {
  name = 'CreditDebt1758000000026';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "creditsDebt" bigint NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "users" ADD "chargebackAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "chargebackAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "creditsDebt"`);
  }
}
