import { MigrationInterface, QueryRunner } from 'typeorm';

/** DYNAMIC-SITES-PLAN DY0.1: the per-account `apps` flag (data, the store and the App API), set by our team. */
export class AppsFlag1758000000030 implements MigrationInterface {
  name = 'AppsFlag1758000000030';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "appsEnabledAt" TIMESTAMP WITH TIME ZONE`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "appsEnabledAt"`);
  }
}
