import { MigrationInterface, QueryRunner } from 'typeorm';

/** ANALYTICS-SEO-PLAN AS3.1, AS4.1: projects already published get Analytics and SEO & AI search, as a first publish
 * now does. */
export class AnalyticsSeoCapabilities1758000000052 implements MigrationInterface {
  name = 'AnalyticsSeoCapabilities1758000000052';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE projects SET capabilities = ARRAY(SELECT DISTINCT unnest(capabilities || ARRAY['analytics', 'seo']::text[]))
        WHERE "publishedAt" IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE projects SET capabilities = array_remove(array_remove(capabilities, 'analytics'), 'seo')`,
    );
  }
}
