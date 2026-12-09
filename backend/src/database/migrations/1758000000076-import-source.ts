import { MigrationInterface, QueryRunner } from 'typeorm';

/** CLONE-IMPORT-PLAN IM4.2: the code version an imported project starts from (`IMPORT`). */
export class ImportSource1758000000076 implements MigrationInterface {
  name = 'ImportSource1758000000076';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TYPE "public"."code_versions_source_enum" ADD VALUE IF NOT EXISTS 'IMPORT'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    // Postgres can't drop an enum value; imported versions read as the owner's.
    await runner.query(`UPDATE "code_versions" SET "source" = 'OWNER' WHERE "source" = 'IMPORT'`);
  }
}
