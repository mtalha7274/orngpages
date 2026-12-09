import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CHAT-BUILDER-PLAN Y1.2–Y1.4 and FOLLOW-THROUGH-PLAN T2.4, T7.1: how each turn ended, the owner's requests when one
 * message held several, whether the owner's next message said something was missed, and when the site first
 * changed. Each model call also keeps its lane, timing, host and what the provider billed: container logs are lost on
 * every deploy, so the speed numbers live here. Older rows stay null.
 */
export class RunOutcomes1758000000024 implements MigrationInterface {
  name = 'RunOutcomes1758000000024';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "outcome" text`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "requestItems" jsonb`);
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "correctedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(
      `ALTER TABLE "agent_runs" ADD "firstChangeAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "lane" text`);
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "ms" integer`);
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "ttftMs" integer`);
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "host" text`);
    await queryRunner.query(`ALTER TABLE "ai_usages" ADD "billedUsd" numeric(10,6)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "billedUsd"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "host"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "ttftMs"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "ms"`);
    await queryRunner.query(`ALTER TABLE "ai_usages" DROP COLUMN "lane"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "firstChangeAt"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "correctedAt"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "requestItems"`);
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "outcome"`);
  }
}
