import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MCP-SERVER-PLAN 7: the MCP server's apps, connections, the projects each may reach, its tokens (hashes only) and the
 * tool-call audit, plus the `EXTERNAL` code version source and the app's name on such versions. Additive: nothing
 * writes here until `MCP_SERVER_ENABLED` is on and an owner connects an app.
 */
export class McpServer1758000000079 implements MigrationInterface {
  name = 'McpServer1758000000079';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "mcp_clients" (
        "id" uuid NOT NULL,
        "clientId" text NOT NULL,
        "kind" text NOT NULL,
        "name" text NOT NULL,
        "logoUri" text,
        "clientUri" text,
        "redirectUris" jsonb NOT NULL,
        "metadataFetchedAt" TIMESTAMP WITH TIME ZONE,
        "lastUsedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_clients" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_mcp_clients_kind" CHECK ("kind" IN ('dcr', 'cimd'))
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_mcp_clients_client_id" ON "mcp_clients" ("clientId")`,
    );

    await runner.query(
      `CREATE TABLE "mcp_grants" (
        "id" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "clientId" uuid NOT NULL,
        "scopes" text array NOT NULL,
        "allProjects" boolean NOT NULL DEFAULT false,
        "lastUsedAt" TIMESTAMP WITH TIME ZONE,
        "revokedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_grants" PRIMARY KEY ("id"),
        CONSTRAINT "FK_mcp_grants_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_mcp_grants_client" FOREIGN KEY ("clientId") REFERENCES "mcp_clients"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(`CREATE INDEX "IDX_mcp_grants_user" ON "mcp_grants" ("userId")`);

    await runner.query(
      `CREATE TABLE "mcp_grant_projects" (
        "grantId" uuid NOT NULL,
        "projectId" uuid NOT NULL,
        CONSTRAINT "PK_mcp_grant_projects" PRIMARY KEY ("grantId", "projectId"),
        CONSTRAINT "FK_mcp_grant_projects_grant" FOREIGN KEY ("grantId") REFERENCES "mcp_grants"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_mcp_grant_projects_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_mcp_grant_projects_project" ON "mcp_grant_projects" ("projectId")`,
    );

    await runner.query(
      `CREATE TABLE "mcp_tokens" (
        "id" uuid NOT NULL,
        "grantId" uuid NOT NULL,
        "kind" text NOT NULL,
        "tokenHash" bytea NOT NULL,
        "familyId" uuid NOT NULL,
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "usedAt" TIMESTAMP WITH TIME ZONE,
        "revokedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_tokens" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_mcp_tokens_kind" CHECK ("kind" IN ('access', 'refresh')),
        CONSTRAINT "FK_mcp_tokens_grant" FOREIGN KEY ("grantId") REFERENCES "mcp_grants"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(`CREATE UNIQUE INDEX "UQ_mcp_tokens_hash" ON "mcp_tokens" ("tokenHash")`);
    await runner.query(`CREATE INDEX "IDX_mcp_tokens_grant" ON "mcp_tokens" ("grantId")`);
    await runner.query(`CREATE INDEX "IDX_mcp_tokens_family" ON "mcp_tokens" ("familyId")`);

    await runner.query(
      `CREATE TABLE "mcp_tool_calls" (
        "id" uuid NOT NULL,
        "grantId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "projectId" uuid,
        "tool" text NOT NULL,
        "ok" boolean NOT NULL,
        "errorCode" text,
        "durationMs" integer NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_mcp_tool_calls" PRIMARY KEY ("id"),
        CONSTRAINT "FK_mcp_tool_calls_grant" FOREIGN KEY ("grantId") REFERENCES "mcp_grants"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_mcp_tool_calls_user_created" ON "mcp_tool_calls" ("userId", "createdAt")`,
    );
    await runner.query(`CREATE INDEX "IDX_mcp_tool_calls_grant" ON "mcp_tool_calls" ("grantId")`);

    await runner.query(
      `ALTER TYPE "public"."code_versions_source_enum" ADD VALUE IF NOT EXISTS 'EXTERNAL'`,
    );
    await runner.query(`ALTER TABLE "code_versions" ADD "externalClient" text`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "code_versions" DROP COLUMN "externalClient"`);
    // Postgres can't drop an enum value (as in migration 076): outside changes read as the owner's.
    await runner.query(`UPDATE "code_versions" SET "source" = 'OWNER' WHERE "source" = 'EXTERNAL'`);
    await runner.query(`DROP TABLE "mcp_tool_calls"`);
    await runner.query(`DROP TABLE "mcp_tokens"`);
    await runner.query(`DROP TABLE "mcp_grant_projects"`);
    await runner.query(`DROP TABLE "mcp_grants"`);
    await runner.query(`DROP TABLE "mcp_clients"`);
  }
}
