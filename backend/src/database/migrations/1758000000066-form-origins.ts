import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CODE-EXPORT-PLAN CE4: lead forms on an exported copy of a site. Each project's allowed outside sites (empty: none),
 * the outside site a lead came from, and the owner's notice when those posts are turned away. Additive.
 */
export class FormOrigins1758000000066 implements MigrationInterface {
  name = 'FormOrigins1758000000066';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" ADD "formOrigins" text array NOT NULL DEFAULT '{}'`);
    await runner.query(`ALTER TABLE "contacts" ADD "origin" text`);
    await runner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'FORM_REFUSED'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    // The FORM_REFUSED value stays (Postgres can't drop an enum value); its rows go.
    await runner.query(`DELETE FROM "notifications" WHERE "type" = 'FORM_REFUSED'`);
    await runner.query(`ALTER TABLE "contacts" DROP COLUMN "origin"`);
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "formOrigins"`);
  }
}
