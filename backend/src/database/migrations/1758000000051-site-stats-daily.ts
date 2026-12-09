import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ANALYTICS-SEO-PLAN AS2.3, AS2.9: daily rollups per site (no visitor rows). `sourceGroup` is `all` or one source
 * group, so each Analytics tab reads its own rows; `value` is empty for the day's totals. The old page-view counts
 * (`site_visits`) are copied in as page views (visits and visitors start at release); call taps become actions,
 * WhatsApp taps are left behind (AS2.11). `site_visits` is dropped one release later.
 */
export class SiteStatsDaily1758000000051 implements MigrationInterface {
  name = 'SiteStatsDaily1758000000051';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "site_stats_daily" (
        "projectId" uuid NOT NULL,
        "day" date NOT NULL,
        "sourceGroup" text NOT NULL,
        "dimension" text NOT NULL,
        "value" text NOT NULL DEFAULT '',
        "pageviews" integer NOT NULL DEFAULT 0,
        "visits" integer NOT NULL DEFAULT 0,
        "visitors" integer NOT NULL DEFAULT 0,
        "actions" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_site_stats_daily" PRIMARY KEY ("projectId", "day", "sourceGroup", "dimension", "value"),
        CONSTRAINT "FK_site_stats_daily_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`);
    await runner.query(`
      INSERT INTO "site_stats_daily" ("projectId", "day", "sourceGroup", "dimension", "value", "pageviews")
      SELECT "projectId", "day", 'all', 'page', "path", "visits" FROM "site_visits" WHERE "path" NOT LIKE 'tap:%'`);
    await runner.query(`
      INSERT INTO "site_stats_daily" ("projectId", "day", "sourceGroup", "dimension", "value", "pageviews")
      SELECT "projectId", "day", 'all', 'total', '', SUM("visits") FROM "site_visits"
       WHERE "path" NOT LIKE 'tap:%' GROUP BY "projectId", "day"`);
    await runner.query(`
      INSERT INTO "site_stats_daily" ("projectId", "day", "sourceGroup", "dimension", "value", "actions")
      SELECT "projectId", "day", 'all', 'action', 'call', "visits" FROM "site_visits" WHERE "path" = 'tap:call'`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "site_stats_daily"`);
  }
}
