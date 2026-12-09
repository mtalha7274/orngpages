import { MigrationInterface, QueryRunner } from 'typeorm';

/** docs/archive/MULTI-PROJECT-PLAN.md M1: soft delete with a restore window, and a home-page thumbnail per site. */
export class ProjectSoftDelete1758000000014 implements MigrationInterface {
  name = 'ProjectSoftDelete1758000000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" ADD "deletedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "projects" ADD "thumbnailUrl" text`);
    await queryRunner.query(
      `CREATE INDEX "IDX_projects_deletedAt" ON "projects" ("deletedAt") WHERE "deletedAt" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_projects_deletedAt"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "thumbnailUrl"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "deletedAt"`);
  }
}
