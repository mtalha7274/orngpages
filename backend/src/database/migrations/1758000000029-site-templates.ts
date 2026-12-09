import { MigrationInterface, QueryRunner } from 'typeorm';

/** Site templates (docs/TEMPLATES-PLAN.md): finished code sites an owner can start from for a fixed credit price. */
export class SiteTemplates1758000000029 implements MigrationInterface {
  name = 'SiteTemplates1758000000029';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "site_templates" (
        "id" uuid PRIMARY KEY,
        "slug" text NOT NULL,
        "name" text NOT NULL,
        "category" text NOT NULL,
        "description" text NOT NULL,
        "sampleBusinessName" text NOT NULL,
        "files" jsonb NOT NULL,
        "pages" jsonb NOT NULL,
        "thumbnailUrl" text,
        "priceMicros" bigint NOT NULL DEFAULT 0,
        "published" boolean NOT NULL DEFAULT false,
        "sortOrder" integer NOT NULL DEFAULT 0,
        "useCount" integer NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "site_templates_slug" ON "site_templates" ("slug")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "site_templates"`);
  }
}
