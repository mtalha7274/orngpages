import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MCP-FIRST-PLAN MF4.1: a project's shared log with the owner's connected AI. Additive: a new, empty table, gone with
 * its project.
 */
export class ProjectLog1758000000082 implements MigrationInterface {
  name = 'ProjectLog1758000000082';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "project_log_entries" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "projectId" uuid NOT NULL,
        "author" text NOT NULL,
        "grantId" uuid,
        "clientName" text,
        "kind" text NOT NULL,
        "text" text NOT NULL,
        "data" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "readAt" TIMESTAMP WITH TIME ZONE,
        "readByGrantId" uuid,
        "readByClientName" text,
        CONSTRAINT "PK_project_log_entries" PRIMARY KEY ("id"),
        CONSTRAINT "FK_project_log_entries_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_project_log_entries_grant" FOREIGN KEY ("grantId") REFERENCES "mcp_grants"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_project_log_entries_read_by" FOREIGN KEY ("readByGrantId") REFERENCES "mcp_grants"("id") ON DELETE SET NULL
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_log_entries_project" ON "project_log_entries" ("projectId", "id")`,
    );
    // Unread owner messages and answers, which every tool result counts.
    await runner.query(
      `CREATE INDEX "IDX_project_log_entries_unread" ON "project_log_entries" ("projectId")
        WHERE "author" = 'OWNER' AND "readAt" IS NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "project_log_entries"`);
  }
}
