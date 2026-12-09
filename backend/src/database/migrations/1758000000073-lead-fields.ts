import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CLONE-IMPORT-PLAN LF1.1, LF4.3: leads keep every field their form had (`contacts.fields`, the latest submission's,
 * in the form's order; each submission's in its activity) and the form they came through (`contacts.formKey`). A lead
 * needs any one filled field now, not a name, email or phone (LF0.2). `projects.formEndpointUrl` is the owner's own
 * address their forms post to instead of Leads.
 */
export class LeadFields1758000000073 implements MigrationInterface {
  name = 'LeadFields1758000000073';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "contacts" ADD COLUMN "fields" jsonb, ADD COLUMN "formKey" text`,
    );
    await runner.query(
      `UPDATE "contacts" SET "formKey" = substring("source" from 14) WHERE "source" LIKE 'contact-form:%'`,
    );
    await runner.query(
      `CREATE INDEX "IDX_contacts_project_form" ON "contacts" ("projectId", "formKey")`,
    );
    await runner.query(`ALTER TABLE "contacts" DROP CONSTRAINT "contact_has_identity"`);
    await runner.query(
      `ALTER TABLE "contacts" ADD CONSTRAINT "contact_has_identity" CHECK ("name" IS NOT NULL OR "email" IS NOT NULL OR "phone" IS NOT NULL OR "message" IS NOT NULL OR jsonb_array_length(COALESCE("fields", '[]'::jsonb)) > 0)`,
    );
    await runner.query(`ALTER TABLE "projects" ADD COLUMN "formEndpointUrl" text`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "formEndpointUrl"`);
    await runner.query(`ALTER TABLE "contacts" DROP CONSTRAINT "contact_has_identity"`);
    // Leads with only other fields can't meet the old rule; they go with the columns.
    await runner.query(
      `DELETE FROM "contacts" WHERE "name" IS NULL AND "email" IS NULL AND "phone" IS NULL`,
    );
    await runner.query(
      `ALTER TABLE "contacts" ADD CONSTRAINT "contact_has_identity" CHECK ("name" IS NOT NULL OR "email" IS NOT NULL OR "phone" IS NOT NULL)`,
    );
    await runner.query(`DROP INDEX IF EXISTS "IDX_contacts_project_form"`);
    await runner.query(`ALTER TABLE "contacts" DROP COLUMN "formKey", DROP COLUMN "fields"`);
  }
}
