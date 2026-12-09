import { MigrationInterface, QueryRunner } from 'typeorm';

/** Owners make projects now, not sites: the default name follows (`ProjectsService.create`). */
export class UntitledProject1758000000038 implements MigrationInterface {
  name = 'UntitledProject1758000000038';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "projects" SET "name" = 'Untitled project' WHERE "name" = 'Untitled site'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "projects" SET "name" = 'Untitled site' WHERE "name" = 'Untitled project'`,
    );
  }
}
