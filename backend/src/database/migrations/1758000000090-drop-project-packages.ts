import { MigrationInterface, QueryRunner } from 'typeorm';
import { ProjectPackages1758000000089 } from './1758000000089-project-packages';

/**
 * SELF-HOSTED-TO-HOSTED (2026-12-11): the project file (export and import) is removed; moving a project stays the
 * email invite. Drops what migration 089 added: `project_packages` and `projects.awaitingSecrets`. 089 stays, so
 * databases that ran it and fresh ones end the same.
 */
export class DropProjectPackages1758000000090 implements MigrationInterface {
  name = 'DropProjectPackages1758000000090';

  async up(runner: QueryRunner): Promise<void> {
    await new ProjectPackages1758000000089().down(runner);
  }

  async down(runner: QueryRunner): Promise<void> {
    await new ProjectPackages1758000000089().up(runner);
  }
}
