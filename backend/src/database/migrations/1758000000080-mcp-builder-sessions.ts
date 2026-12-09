import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MCP-SERVER-PLAN MC10 (Q4): which builder chat an outside app's messages go to, one per connection and project.
 * Additive; nothing writes here until a connection with `builder:chat` sends a message.
 */
export class McpBuilderSessions1758000000080 implements MigrationInterface {
  name = 'McpBuilderSessions1758000000080';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "mcp_builder_sessions" (
        "grantId" uuid NOT NULL,
        "projectId" uuid NOT NULL,
        "sessionId" uuid NOT NULL,
        CONSTRAINT "PK_mcp_builder_sessions" PRIMARY KEY ("grantId", "projectId"),
        CONSTRAINT "FK_mcp_builder_sessions_grant" FOREIGN KEY ("grantId") REFERENCES "mcp_grants"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_mcp_builder_sessions_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_mcp_builder_sessions_session" FOREIGN KEY ("sessionId") REFERENCES "agent_sessions"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_mcp_builder_sessions_session" ON "mcp_builder_sessions" ("sessionId")`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "mcp_builder_sessions"`);
  }
}
