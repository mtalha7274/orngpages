import { MigrationInterface, QueryRunner } from 'typeorm';

/** EXPERIENCE-PLAN U7.7: "Jordan's request is 24 hours old. Reply now?" in the bell and as a push. */
export class LeadWaitingNotification1758000000017 implements MigrationInterface {
  name = 'LeadWaitingNotification1758000000017';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'LEAD_WAITING'`,
    );
  }

  public async down(): Promise<void> {
    // Postgres can't drop an enum value; an unused 'LEAD_WAITING' is harmless.
  }
}
