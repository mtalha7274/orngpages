import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CODE-EXPORT-PLAN CE1.13.1: files and folders the owner locked from the AI (a folder ends with `/`). Paths only, at
 * most 200 (checked by the API). Additive: every project starts with none.
 */
export class CodeLocks1758000000065 implements MigrationInterface {
  name = 'CodeLocks1758000000065';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "projects" ADD "codeLockedPaths" text array NOT NULL DEFAULT '{}'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "codeLockedPaths"`);
  }
}
