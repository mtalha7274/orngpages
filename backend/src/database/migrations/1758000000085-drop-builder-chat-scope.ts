import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * MCP-SERVER-PLAN MC10 removed (you, 2026-12-07): connected apps no longer drive our builder, so `ask_builder`,
 * `get_builder_run` and their `builder:chat` permission are gone. Connections that held it keep their other
 * permissions. `mcp_builder_sessions` stays: its chats are the owner's, still in the dashboard.
 */
export class DropBuilderChatScope1758000000085 implements MigrationInterface {
  name = 'DropBuilderChatScope1758000000085';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE "mcp_grants" SET "scopes" = array_remove("scopes", 'builder:chat') WHERE 'builder:chat' = ANY("scopes")`,
    );
  }

  async down(): Promise<void> {
    // Nothing to put back: the permission no longer exists.
  }
}
