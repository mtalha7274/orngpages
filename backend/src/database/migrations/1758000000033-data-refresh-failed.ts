import { MigrationInterface, QueryRunner } from 'typeorm';

/** DYNAMIC-SITES-PLAN DY2.4: when the live pages last failed to refresh after records changed (the owner's banner). */
export class DataRefreshFailed1758000000033 implements MigrationInterface {
  name = 'DataRefreshFailed1758000000033';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "projects" ADD "dataRefreshFailedAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "dataRefreshFailedAt"`);
  }
}
