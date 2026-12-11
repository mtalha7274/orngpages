import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TEAMS-PLAN TM6 (§8, TM0.7): the sender ticked "Keep me on the team as a developer" when handing a project over. The
 * hosted product makes them a member when it's accepted (the recipient may untick it); self-hosted ignores it.
 */
export class TransferKeepSender1758000000094 implements MigrationInterface {
  name = 'TransferKeepSender1758000000094';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_transfers" ADD COLUMN "keepSender" boolean NOT NULL DEFAULT false`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "project_transfers" DROP COLUMN "keepSender"`);
  }
}
