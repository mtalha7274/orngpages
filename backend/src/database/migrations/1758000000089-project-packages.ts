import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * SELF-HOSTED-TO-HOSTED OS6.5, OS6.14, OS6.22: a project exported to a file and imported into another install.
 * - `project_packages`: one export or import, its stored file and its progress.
 * - `projects.awaitingSecrets`: the secrets an imported project used, by name, waiting for their values (values never
 *   travel in a package); the Secrets page lists them and publishing warns until they're filled in.
 * Both dropped by migration 090 (the project file was removed the same day).
 */
export class ProjectPackages1758000000089 implements MigrationInterface {
  name = 'ProjectPackages1758000000089';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "project_packages" (
        "id" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "direction" text NOT NULL,
        "status" text NOT NULL,
        "projectId" uuid,
        "projectName" text,
        "packageId" uuid NOT NULL,
        "fileName" text NOT NULL,
        "storageKey" text,
        "uploadId" text,
        "parts" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "bytes" bigint,
        "preamble" jsonb,
        "encrypted" boolean NOT NULL DEFAULT false,
        "people" boolean NOT NULL DEFAULT false,
        "step" text,
        "done" integer,
        "total" integer,
        "error" text,
        "notes" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "expiresAt" timestamptz NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_project_packages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_project_packages_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_project_packages_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id")
          ON DELETE SET NULL,
        CONSTRAINT "project_packages_direction" CHECK ("direction" IN ('export', 'import')),
        CONSTRAINT "project_packages_status" CHECK (
          "status" IN ('uploading', 'queued', 'working', 'done', 'failed', 'cancelled', 'expired'))
      )`);
    await runner.query(
      `CREATE INDEX "IDX_project_packages_user" ON "project_packages" ("userId", "createdAt")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_packages_package" ON "project_packages" ("userId", "packageId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_packages_expires" ON "project_packages" ("expiresAt")`,
    );
    await runner.query(
      `ALTER TABLE "projects" ADD "awaitingSecrets" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "awaitingSecrets"`);
    await runner.query(`DROP TABLE "project_packages"`);
  }
}
