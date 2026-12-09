import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ANALYTICS-SEO-PLAN AS1.9-AS1.11: the owner's search settings (hidden from search engines, AI training blocked,
 * verification tags), and the settings each live render used, so a change re-renders the live site.
 */
export class SearchSettings1758000000050 implements MigrationInterface {
  name = 'SearchSettings1758000000050';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "projects" ADD "searchSettings" jsonb NOT NULL DEFAULT '{}'`);
    await runner.query(`ALTER TABLE "deployments" ADD "renderedSearch" jsonb`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "deployments" DROP COLUMN "renderedSearch"`);
    await runner.query(`ALTER TABLE "projects" DROP COLUMN "searchSettings"`);
  }
}
