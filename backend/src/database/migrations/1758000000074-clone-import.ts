import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CLONE-IMPORT-PLAN CN4.4, IM4.4, CN-G2: where a cloned or imported project came from (shown in the admin), and the
 * `IMPORTED` asset kind for photos taken from a cloned site or an uploaded project (SITE-IMPORT-PLAN I3.2).
 */
export class CloneImport1758000000074 implements MigrationInterface {
  name = 'CloneImport1758000000074';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TYPE "public"."assets_kind_enum" ADD VALUE IF NOT EXISTS 'IMPORTED'`);
    await runner.query(`ALTER TABLE "projects" ADD "clonedFrom" jsonb`);
    await runner.query(`ALTER TABLE "projects" ADD "importedFrom" jsonb`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "importedFrom"`);
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "clonedFrom"`);
    // Postgres can't drop an enum value; IMPORTED rows become uploads.
    await runner.query(`UPDATE "assets" SET "kind" = 'UPLOAD' WHERE "kind" = 'IMPORTED'`);
  }
}
