import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPEN-ISSUES O30: the seed templates and their AI draft suggestions are retired. Nothing in the product read
 * them since the chat intake and the code build replaced the "pick one of three drafts" start. Drops both tables
 * and `projects.templateId` (which never had a foreign key). `down` brings back the empty tables only; the rows
 * aren't restorable (they were seed data and abandoned drafts).
 */
export class DropTemplates1758000000023 implements MigrationInterface {
  name = 'DropTemplates1758000000023';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "template_suggestions"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "public"."template_suggestions_status_enum"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "templates"`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN IF EXISTS "templateId"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "projects" ADD "templateId" uuid`);
    await queryRunner.query(
      `CREATE TABLE "templates" ("id" uuid NOT NULL, "key" character varying NOT NULL, "name" character varying NOT NULL, "description" text NOT NULL, "verticals" text array NOT NULL, "vibes" text array NOT NULL, "theme" jsonb NOT NULL, "siteSettingsDefaults" jsonb NOT NULL, "sections" jsonb NOT NULL, "thumbnailUrl" text, "isActive" boolean NOT NULL DEFAULT true, "sortOrder" integer NOT NULL DEFAULT '0', CONSTRAINT "PK_515948649ce0bbbe391de702ae5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_526cbcc4e041988e65aec63bfb" ON "templates" ("key") `,
    );
    await queryRunner.query(
      `CREATE TYPE "public"."template_suggestions_status_enum" AS ENUM('PENDING', 'READY', 'FAILED')`,
    );
    await queryRunner.query(
      `CREATE TABLE "template_suggestions" ("id" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "projectId" uuid NOT NULL, "batchId" uuid NOT NULL, "templateId" uuid, "status" "public"."template_suggestions_status_enum" NOT NULL DEFAULT 'PENDING', "rank" integer NOT NULL, "title" text, "rationale" text, "theme" jsonb, "sections" jsonb, "error" text, "feedback" jsonb, "seo" jsonb, CONSTRAINT "PK_867cd7dae0d6dee5e3f07722716" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_819b48f252a65d0bfbd91ca274" ON "template_suggestions" ("projectId", "batchId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "template_suggestions" ADD CONSTRAINT "FK_f1135437e178fc783c1b02309c7" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }
}
