import { MigrationInterface, QueryRunner } from 'typeorm';

/** CODE-SITE-PLAN C2.1: sites become code. Additive only: sections stay as read-only history, and each project
 * is converted on first use (or by `pnpm code:convert-all`, C4.3). */
export class CodeSites1758000000012 implements MigrationInterface {
  name = 'CodeSites1758000000012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."code_versions_source_enum" AS ENUM('AI', 'OWNER', 'MIGRATION', 'TEMPLATE', 'REVERT')`,
    );
    await queryRunner.query(`CREATE TABLE "code_versions" (
      "id" uuid NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "projectId" uuid NOT NULL,
      "parentVersionId" uuid,
      "source" "public"."code_versions_source_enum" NOT NULL,
      "runId" uuid,
      "toolCallId" text,
      "userId" uuid,
      "summary" text NOT NULL,
      "reason" text,
      "files" jsonb NOT NULL,
      "affectedSectionIds" jsonb NOT NULL DEFAULT '[]',
      "contentVersion" integer NOT NULL,
      "revertsVersionId" uuid,
      "revertedAt" TIMESTAMP WITH TIME ZONE,
      CONSTRAINT "PK_code_versions" PRIMARY KEY ("id"),
      CONSTRAINT "FK_code_versions_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_code_versions_project_created" ON "code_versions" ("projectId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "code_version_idempotency" ON "code_versions" ("runId", "toolCallId") WHERE "runId" IS NOT NULL AND "toolCallId" IS NOT NULL`,
    );
    await queryRunner.query(`CREATE TABLE "project_files" (
      "projectId" uuid NOT NULL,
      "path" text NOT NULL,
      "content" text NOT NULL,
      "versionId" uuid NOT NULL,
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_project_files" PRIMARY KEY ("projectId", "path"),
      CONSTRAINT "FK_project_files_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_project_files_version" ON "project_files" ("versionId")`,
    );
    await queryRunner.query(`ALTER TABLE "projects" ADD "codeVersionId" uuid`);
    await queryRunner.query(`ALTER TABLE "deployments" ADD "codeVersionId" uuid`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "codeVersionId"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "codeVersionId"`);
    await queryRunner.query(`DROP TABLE "project_files"`);
    await queryRunner.query(`DROP TABLE "code_versions"`);
    await queryRunner.query(`DROP TYPE "public"."code_versions_source_enum"`);
  }
}
