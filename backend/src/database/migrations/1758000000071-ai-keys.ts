import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AI-KEYS-PLAN AK1.2, AK2.1, AK5.1: the OrngBot popup's capability is now `chatbot` (renamed before `ai` takes its new
 * meaning, so no project shows the new AI as on); the projects' AI keys (the api process only: no grant to the app
 * role); which key and task each usage row was for.
 */
export class AiKeys1758000000071 implements MigrationInterface {
  name = 'AiKeys1758000000071';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE projects SET capabilities = array_replace(capabilities, 'ai', 'chatbot') WHERE 'ai' = ANY(capabilities)`,
    );
    await runner.query(`CREATE TABLE "ai_keys" (
      "id" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "kind" text NOT NULL,
      "name" text NOT NULL,
      "prefix" text,
      "hash" text,
      "monthlyCapMicros" bigint,
      "spentMicros" bigint NOT NULL DEFAULT 0,
      "calls" integer NOT NULL DEFAULT 0,
      "spentMonth" text,
      "pausedAt" timestamptz,
      "lastUsedAt" timestamptz,
      "revokedAt" timestamptz,
      "createdBy" text NOT NULL DEFAULT 'owner',
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "PK_ai_keys" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_ai_keys_hash" UNIQUE ("hash"),
      CONSTRAINT "CHK_ai_keys_kind" CHECK ("kind" IN ('site', 'secret')),
      CONSTRAINT "FK_ai_keys_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
    )`);
    await runner.query(
      `CREATE INDEX "IDX_ai_keys_project" ON "ai_keys" ("projectId", "createdAt")`,
    );
    // AK2.3: one site key per project.
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_ai_keys_site" ON "ai_keys" ("projectId") WHERE "kind" = 'site'`,
    );
    await runner.query(
      `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orngpages_app') THEN
         REVOKE ALL ON "ai_keys" FROM orngpages_app; END IF; END $$`,
    );
    await runner.query(
      `ALTER TABLE "ai_usages" ADD COLUMN "aiKeyId" uuid, ADD COLUMN "aiTask" text`,
    );
    await runner.query(
      `CREATE INDEX "IDX_ai_usages_ai_key" ON "ai_usages" ("aiKeyId", "createdAt") WHERE "aiKeyId" IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX IF EXISTS "IDX_ai_usages_ai_key"`);
    await runner.query(`ALTER TABLE "ai_usages" DROP COLUMN "aiTask", DROP COLUMN "aiKeyId"`);
    await runner.query(`DROP TABLE "ai_keys"`);
    await runner.query(`UPDATE projects SET capabilities = array_remove(capabilities, 'ai')`);
    await runner.query(
      `UPDATE projects SET capabilities = array_replace(capabilities, 'chatbot', 'ai') WHERE 'chatbot' = ANY(capabilities)`,
    );
  }
}
