import { MigrationInterface, QueryRunner } from 'typeorm';

/** B13.4.1/4.3: `subscriptions.pastDueSince` backs the 7-day grace period, `projects.unpublishReason`
 * distinguishes an owner's own unpublish from a billing lapse, and the two new notification types cover the
 * lapse and the pre-cancellation reminder emails. */
export class AddBillingSubscriptionLifecycle1758000000007 implements MigrationInterface {
  name = 'AddBillingSubscriptionLifecycle1758000000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."projects_unpublishreason_enum" AS ENUM('OWNER', 'SUBSCRIPTION_ENDED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "projects" ADD "unpublishReason" "public"."projects_unpublishreason_enum"`,
    );
    await queryRunner.query(
      `ALTER TABLE "subscriptions" ADD "pastDueSince" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE 'SUBSCRIPTION_LAPSED'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE 'SUBSCRIPTION_ENDING_SOON'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."notifications_type_enum_old" AS ENUM('NEW_LEAD', 'DOMAIN_CONNECTED', 'DOMAIN_BROKEN', 'PUBLISH_FAILED', 'PAYMENT_FAILED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ALTER COLUMN "type" TYPE "public"."notifications_type_enum_old" USING "type"::"text"::"public"."notifications_type_enum_old"`,
    );
    await queryRunner.query(`DROP TYPE "public"."notifications_type_enum"`);
    await queryRunner.query(
      `ALTER TYPE "public"."notifications_type_enum_old" RENAME TO "notifications_type_enum"`,
    );
    await queryRunner.query(`ALTER TABLE "subscriptions" DROP COLUMN "pastDueSince"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "unpublishReason"`);
    await queryRunner.query(`DROP TYPE "public"."projects_unpublishreason_enum"`);
  }
}
