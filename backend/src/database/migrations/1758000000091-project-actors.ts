import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLES = ['agent_sessions', 'agent_runs', 'deployments', 'project_log_entries'] as const;

/**
 * TEAMS-PLAN TM1.3: who did it, apart from who owns (and pays for) the project. `actorUserId` is the person who
 * started a chat or a run, published, or wrote a log entry; null for rows from before, or written by the owner's
 * tools without a person (the agent's own work, the worker), which read as the owner's. Migration 095 drops the
 * foreign key, so a deleted account's rows keep its id and read as "Former member" (TM6.2).
 */
export class ProjectActors1758000000091 implements MigrationInterface {
  name = 'ProjectActors1758000000091';

  async up(runner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      // eslint-disable-next-line no-await-in-loop -- one table at a time
      await runner.query(`
        ALTER TABLE "${table}" ADD COLUMN "actorUserId" uuid,
          ADD CONSTRAINT "FK_${table}_actor" FOREIGN KEY ("actorUserId")
            REFERENCES "users"("id") ON DELETE SET NULL`);
    }
    // Each person's own chats in a project (TM0.6).
    await runner.query(
      `CREATE INDEX "IDX_agent_sessions_project_actor" ON "agent_sessions" ("projectId", "actorUserId")`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX "IDX_agent_sessions_project_actor"`);
    for (const table of TABLES) {
      // eslint-disable-next-line no-await-in-loop -- one table at a time
      await runner.query(`ALTER TABLE "${table}" DROP COLUMN "actorUserId"`);
    }
  }
}
