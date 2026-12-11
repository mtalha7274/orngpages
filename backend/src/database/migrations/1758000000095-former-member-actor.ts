import type { MigrationInterface, QueryRunner } from 'typeorm';

const TABLES = ['agent_sessions', 'agent_runs', 'deployments', 'project_log_entries'] as const;

/**
 * TEAMS-PLAN TM6.2 (§7): a member who deletes their account shows as "Former member" on what they did. Migration 091
 * set `actorUserId` to null with the account, which made their chats, runs, publishes and log entries read as the
 * owner's. Without the foreign key the id stays: it points at no one (the account's row, name and email are gone),
 * and the timeline names it "Former member". Their chats also stay out of the owner's own list.
 */
export class FormerMemberActor1758000000095 implements MigrationInterface {
  name = 'FormerMemberActor1758000000095';

  async up(runner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      // oxlint-disable-next-line no-await-in-loop -- one table at a time
      await runner.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "FK_${table}_actor"`);
    }
  }

  async down(runner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      // oxlint-disable-next-line no-await-in-loop -- one table at a time
      await runner.query(`
        UPDATE "${table}" t SET "actorUserId" = NULL
         WHERE t."actorUserId" IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = t."actorUserId")`);
      // oxlint-disable-next-line no-await-in-loop -- one table at a time
      await runner.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "FK_${table}_actor" FOREIGN KEY ("actorUserId")
          REFERENCES "users"("id") ON DELETE SET NULL`);
    }
  }
}
