import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SHARED-DATA-PLAN SD1.1: a project can use another project's data (its "data home"). Additive: a new nullable
 * column, empty for every project, so nothing changes until an owner links two projects. Deleting the home clears
 * the link (soft deletes clear it in code). The app role reads it to follow the link on the visitors' API.
 */
export class SharedData1758000000083 implements MigrationInterface {
  name = 'SharedData1758000000083';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "dataHomeId" uuid`);
    await runner.query(
      `ALTER TABLE "projects" ADD CONSTRAINT "FK_projects_data_home" FOREIGN KEY ("dataHomeId") REFERENCES "projects"("id") ON DELETE SET NULL`,
    );
    await runner.query(
      `ALTER TABLE "projects" ADD CONSTRAINT "CHK_projects_data_home_not_self" CHECK ("dataHomeId" IS NULL OR "dataHomeId" <> "id")`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_projects_data_home" ON "projects" ("dataHomeId") WHERE "dataHomeId" IS NOT NULL`,
    );
    await runner.query(`GRANT SELECT ("dataHomeId") ON "projects" TO orngpages_app`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`REVOKE SELECT ("dataHomeId") ON "projects" FROM orngpages_app`);
    await runner.query(`DROP INDEX IF EXISTS "IDX_projects_data_home"`);
    await runner.query(
      `ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "CHK_projects_data_home_not_self"`,
    );
    await runner.query(`ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "FK_projects_data_home"`);
    await runner.query(`ALTER TABLE "projects" DROP COLUMN IF EXISTS "dataHomeId"`);
  }
}
