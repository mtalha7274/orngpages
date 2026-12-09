import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * LAUNCH-FIXES-PLAN L2.1: when a site's first build really finished. Until then, every edit request on that site
 * goes to the build lane as "finish the first website". Sites the AI, the owner or a template already built, and
 * every published site, count as finished, so nothing changes for them.
 */
export class FirstBuildCompleted1758000000022 implements MigrationInterface {
  name = 'FirstBuildCompleted1758000000022';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "projects" ADD "firstBuildCompletedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `UPDATE "projects" p SET "firstBuildCompletedAt" = now()
        WHERE p."activeDeploymentId" IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM "code_versions" v
              WHERE v."projectId" = p.id AND v."source" IN ('AI', 'OWNER', 'TEMPLATE')
           )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "firstBuildCompletedAt"`);
  }
}
