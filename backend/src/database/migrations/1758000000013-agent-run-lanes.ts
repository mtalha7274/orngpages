import { MigrationInterface, QueryRunner } from 'typeorm';

/** AI-COST-PLAN Q1.4: provider requests per run (retries and fallback calls included), to match xAI's dashboard.
 * Q2.1: which lane served the run, and whether the rules or the classifier picked it (to tune the rules). */
export class AgentRunLanes1758000000013 implements MigrationInterface {
  name = 'AgentRunLanes1758000000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "requests" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "lane" text`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "laneSource" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "laneSource"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "lane"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "requests"`);
  }
}
