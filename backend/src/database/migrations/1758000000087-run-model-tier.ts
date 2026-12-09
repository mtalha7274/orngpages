import { MigrationInterface, QueryRunner } from 'typeorm';

/** AI-SETTINGS-PLAN AM2: the model the owner picked for a turn, Fast (the default) or Capable. */
export class RunModelTier1758000000087 implements MigrationInterface {
  name = 'RunModelTier1758000000087';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "agent_runs" ADD COLUMN "modelTier" text NOT NULL DEFAULT 'fast'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "agent_runs" DROP COLUMN "modelTier"`);
  }
}
