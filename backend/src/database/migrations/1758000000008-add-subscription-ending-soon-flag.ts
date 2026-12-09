import { MigrationInterface, QueryRunner } from 'typeorm';

/** B13.4.5: tracks whether the "goes offline in 3 days" reminder has already been sent for the current
 * `cancelAtPeriodEnd` episode, so the daily sweep doesn't resend it every day until the period ends. */
export class AddSubscriptionEndingSoonFlag1758000000008 implements MigrationInterface {
  name = 'AddSubscriptionEndingSoonFlag1758000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD "endingSoonNotifiedAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "endingSoonNotifiedAt"`);
  }
}
