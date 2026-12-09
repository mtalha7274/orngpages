import { MigrationInterface, QueryRunner } from 'typeorm';

/** B14.5.2: `SECTION_SCHEMA_VERSION` bumped to 2 for `contact-form`'s new `consentText` field — new rows
 * default to the new version; existing rows are backfilled by `1-add-contact-form-consent-text.ts` (the
 * content migration, run separately via `run-content-migrations`, not this schema migration). */
export class BumpSectionSchemaVersionDefault1758000000009 implements MigrationInterface {
  name = 'BumpSectionSchemaVersionDefault1758000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "page_sections" ALTER COLUMN "schemaVersion" SET DEFAULT '2'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "page_sections" ALTER COLUMN "schemaVersion" SET DEFAULT '1'`,
    );
  }
}
