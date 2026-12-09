import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Email verification is mandatory: signup no longer signs in, and the landing page's description waits on the
 * account (`pendingPrompt`) until the verification link is opened.
 */
export class MandatoryEmailVerification1758000000020 implements MigrationInterface {
  name = 'MandatoryEmailVerification1758000000020';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "pendingPrompt" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "pendingPrompt"`);
  }
}
