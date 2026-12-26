import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: a Supabase change our own chat asked for keeps its run, so the owner's answer goes back
 * to that chat. Additive; a change outlives its run (deleting a chat empties the column).
 */
export class BackendChangesRun1758000000102 implements MigrationInterface {
  name = 'BackendChangesRun1758000000102';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "backend_changes" ADD "agentRunId" uuid`);
    await runner.query(
      `ALTER TABLE "backend_changes" ADD CONSTRAINT "FK_backend_changes_run"
        FOREIGN KEY ("agentRunId") REFERENCES "agent_runs"("id") ON DELETE SET NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "backend_changes" DROP CONSTRAINT "FK_backend_changes_run"`);
    await runner.query(`ALTER TABLE "backend_changes" DROP COLUMN "agentRunId"`);
  }
}
