import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DYNAMIC-SITES-PLAN DY1.3: owner-managed data. One generic `app_records` table for every site's content collections
 * (stock in a typed column that can't go below zero), `app_record_changes` for Undo, and the project and deployment
 * columns the data refresh and the App API need. Plain tables, no partitioning (§3.5).
 */
export class AppRecords1758000000031 implements MigrationInterface {
  name = 'AppRecords1758000000031';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "app_records" (
      "id" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "env" text NOT NULL,
      "collection" text NOT NULL,
      "data" jsonb NOT NULL DEFAULT '{}',
      "slug" text,
      "position" double precision NOT NULL DEFAULT 0,
      "stock" integer,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "deletedAt" TIMESTAMP WITH TIME ZONE,
      CONSTRAINT "PK_app_records" PRIMARY KEY ("id"),
      CONSTRAINT "FK_app_records_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "app_records_stock_nonnegative" CHECK ("stock" IS NULL OR "stock" >= 0),
      CONSTRAINT "app_records_env" CHECK ("env" IN ('live', 'preview'))
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_app_records_slug" ON "app_records" ("projectId", "env", "collection", "slug") WHERE "slug" IS NOT NULL AND "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_records_position" ON "app_records" ("projectId", "env", "collection", "deletedAt", "position")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_records_created" ON "app_records" ("projectId", "env", "collection", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_records_data" ON "app_records" USING GIN ("data" jsonb_path_ops)`,
    );

    await queryRunner.query(`CREATE TABLE "app_record_changes" (
      "id" uuid NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "projectId" uuid NOT NULL,
      "env" text NOT NULL,
      "changeSetId" uuid NOT NULL,
      "recordId" uuid NOT NULL,
      "before" jsonb,
      "after" jsonb,
      "source" text NOT NULL,
      "runId" uuid,
      "actorUserId" uuid,
      CONSTRAINT "PK_app_record_changes" PRIMARY KEY ("id"),
      CONSTRAINT "FK_app_record_changes_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "app_record_changes_env" CHECK ("env" IN ('live', 'preview')),
      CONSTRAINT "app_record_changes_source" CHECK ("source" IN ('OWNER', 'AI', 'IMPORT'))
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_app_record_changes_set" ON "app_record_changes" ("projectId", "changeSetId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_record_changes_created" ON "app_record_changes" ("projectId", "env", "createdAt")`,
    );

    await queryRunner.query(`ALTER TABLE "projects" ADD "dataRevision" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "deployments" ADD "appDefinition" jsonb`);
    await queryRunner.query(
      `ALTER TABLE "deployments" ADD "dataRevision" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(`ALTER TABLE "deployments" ADD "contentPrefix" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "contentPrefix"`);
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "dataRevision"`);
    await queryRunner.query(`ALTER TABLE "deployments" DROP COLUMN "appDefinition"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "dataRevision"`);
    await queryRunner.query(`DROP TABLE "app_record_changes"`);
    await queryRunner.query(`DROP TABLE "app_records"`);
  }
}
