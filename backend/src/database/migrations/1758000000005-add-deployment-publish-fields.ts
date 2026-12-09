import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDeploymentPublishFields1758000000005 implements MigrationInterface {
  name = 'AddDeploymentPublishFields1758000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "deployments" ADD "isRollback" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "deployments" ADD "changeSummaries" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "deployments" ADD "restorable" boolean NOT NULL DEFAULT true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "restorable"`);
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "changeSummaries"`);
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "isRollback"`);
  }
}
