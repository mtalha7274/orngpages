import { MigrationInterface, QueryRunner } from 'typeorm';

/** APP-INTENT-PLAN AD8: what the owner asked the site to do (a store, bookings…), what code decided and what happened. */
export class RunFeatureIntent1758000000036 implements MigrationInterface {
  name = 'RunFeatureIntent1758000000036';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_runs" ADD "featureIntent" jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "agent_runs" DROP COLUMN "featureIntent"`);
  }
}
