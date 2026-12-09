import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ANALYTICS-SEO-PLAN AS1.1, AS1.7.
 * - `deployments.renderedHost`: the host a live deployment's canonical, `og:url`, sitemap and robots.txt name. When it
 *   isn't the project's current address, the live site is re-rendered. Left empty for older deployments, so the first
 *   nightly sweep re-renders every live site once.
 * - `site_redirects`: old addresses (renamed pages, changed product links) that answer 301 with the new one.
 */
export class SiteAddressAndRedirects1758000000049 implements MigrationInterface {
  name = 'SiteAddressAndRedirects1758000000049';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "deployments" ADD "renderedHost" text`);
    await runner.query(`
      CREATE TABLE "site_redirects" (
        "projectId" uuid NOT NULL,
        "fromPath" text NOT NULL,
        "toPath" text NOT NULL,
        "reason" text NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_site_redirects" PRIMARY KEY ("projectId", "fromPath"),
        CONSTRAINT "CHK_site_redirects_reason" CHECK ("reason" IN ('rename', 'slug', 'owner', 'import')),
        CONSTRAINT "FK_site_redirects_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "site_redirects"`);
    await runner.query(`ALTER TABLE "deployments" DROP COLUMN "renderedHost"`);
  }
}
