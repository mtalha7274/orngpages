import { MigrationInterface, QueryRunner } from 'typeorm';

/** BUILD-DEPTH-PLAN BD2.1: records the AI added as samples (a starter shop, menu or team), until the owner edits them. */
export class RecordSamples1758000000040 implements MigrationInterface {
  name = 'RecordSamples1758000000040';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "app_records" ADD "sample" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "app_records" DROP COLUMN "sample"`);
  }
}
