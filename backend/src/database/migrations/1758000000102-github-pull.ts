import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * GC10: commits made on GitHub come back into the project. `syncedCommitSha` is the commit both sides agreed on last;
 * links from before start from the commit they pushed last. The rest is what a pull waits for, what the owner
 * answered, the images it brought in and what the card shows. Additive.
 */
export class GitHubPull1758000000102 implements MigrationInterface {
  name = 'GitHubPull1758000000102';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_github_links"
        ADD "syncedCommitSha" text,
        ADD "pendingPush" jsonb,
        ADD "decision" jsonb,
        ADD "importedImages" jsonb NOT NULL DEFAULT '{}',
        ADD "lastPull" jsonb`,
    );
    await runner.query(`UPDATE "project_github_links" SET "syncedCommitSha" = "lastCommitSha"`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_github_links"
        DROP COLUMN "lastPull",
        DROP COLUMN "importedImages",
        DROP COLUMN "decision",
        DROP COLUMN "pendingPush",
        DROP COLUMN "syncedCommitSha"`,
    );
  }
}
