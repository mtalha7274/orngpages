import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CODE-EXPORT-PLAN CE1.19: a push to a public repo waits for the owner's yes when files look like they contain a secret
 * key. `hold` is what it waits for, `confirmedSecrets` the (hashed) values already allowed. Additive.
 */
export class GitHubPushHold1758000000101 implements MigrationInterface {
  name = 'GitHubPushHold1758000000101';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_github_links"
        ADD "hold" jsonb,
        ADD "confirmedSecrets" jsonb NOT NULL DEFAULT '[]'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE "project_github_links" DROP COLUMN "confirmedSecrets", DROP COLUMN "hold"`,
    );
  }
}
