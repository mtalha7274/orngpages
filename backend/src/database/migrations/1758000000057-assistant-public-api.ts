import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-APP-PLAN BA6.1, BA7.1, BA7.5: OrngBot's public API and OrngPages as one of its clients.
 *
 * - `assistant_api_keys`: secret keys for platforms (only a SHA-256 hash is stored).
 * - `assistant_sources.externalId` and the `external` kind: pages a platform sends with its own id.
 * - `project_integrations`: an OrngPages project connected to OrngBot with a key the owner pasted (encrypted).
 * - The old direct link goes: `assistant_bots.projectId`, the `site` sources and the `assistant` capability. None of
 *   it reached production.
 */
export class AssistantPublicApi1758000000057 implements MigrationInterface {
  name = 'AssistantPublicApi1758000000057';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "assistant_api_keys" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "botId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "name" text NOT NULL,
        "prefix" text NOT NULL,
        "hash" text NOT NULL,
        "scopes" text[] NOT NULL,
        "lastUsedAt" timestamptz,
        "revokedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_api_keys" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_assistant_api_keys_hash" UNIQUE ("hash"),
        CONSTRAINT "FK_assistant_api_keys_bot"
          FOREIGN KEY ("botId") REFERENCES "assistant_bots"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_assistant_api_keys_user"
          FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE INDEX "IDX_assistant_api_keys_bot" ON "assistant_api_keys" ("botId", "createdAt")`,
    );

    await runner.query(`DELETE FROM "assistant_sources" WHERE "kind" = 'site'`);
    await runner.query(
      `ALTER TABLE "assistant_sources" DROP CONSTRAINT "CHK_assistant_sources_kind"`,
    );
    await runner.query(
      `ALTER TABLE "assistant_sources" ADD CONSTRAINT "CHK_assistant_sources_kind"
         CHECK ("kind" IN ('website', 'text', 'file', 'live', 'external'))`,
    );
    await runner.query(`ALTER TABLE "assistant_sources" ADD "externalId" text`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_sources_external" ON "assistant_sources" ("botId", "externalId")
         WHERE "externalId" IS NOT NULL`,
    );

    await runner.query(`
      CREATE TABLE "project_integrations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "projectId" uuid NOT NULL,
        "kind" text NOT NULL,
        "keyVersion" text NOT NULL,
        "iv" bytea NOT NULL,
        "ciphertext" bytea NOT NULL,
        "authTag" bytea NOT NULL,
        "keyHint" text NOT NULL,
        "botPublicId" text NOT NULL,
        "botName" text NOT NULL,
        "options" jsonb NOT NULL DEFAULT '{}',
        "status" text NOT NULL DEFAULT 'ok',
        "lastSyncAt" timestamptz,
        "lastError" text,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_project_integrations" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_project_integrations_kind" CHECK ("kind" IN ('orngbot')),
        CONSTRAINT "CHK_project_integrations_status" CHECK ("status" IN ('ok', 'key_invalid', 'error')),
        CONSTRAINT "FK_project_integrations_project"
          FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_project_integrations_kind" ON "project_integrations" ("projectId", "kind")`,
    );

    await runner.query(`DROP INDEX IF EXISTS "UQ_assistant_bots_project"`);
    await runner.query(
      `ALTER TABLE "assistant_bots" DROP CONSTRAINT IF EXISTS "FK_assistant_bots_project"`,
    );
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "projectId"`);
    await runner.query(
      `UPDATE "projects" SET "capabilities" = array_remove("capabilities", 'assistant')
         WHERE 'assistant' = ANY("capabilities")`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "assistant_bots" ADD "projectId" uuid`);
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD CONSTRAINT "FK_assistant_bots_project"
         FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE SET NULL`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_bots_project" ON "assistant_bots" ("projectId") WHERE "projectId" IS NOT NULL`,
    );
    await runner.query(`DROP TABLE "project_integrations"`);
    await runner.query(`DROP INDEX "UQ_assistant_sources_external"`);
    await runner.query(`ALTER TABLE "assistant_sources" DROP COLUMN "externalId"`);
    await runner.query(`DELETE FROM "assistant_sources" WHERE "kind" = 'external'`);
    await runner.query(
      `ALTER TABLE "assistant_sources" DROP CONSTRAINT "CHK_assistant_sources_kind"`,
    );
    await runner.query(
      `ALTER TABLE "assistant_sources" ADD CONSTRAINT "CHK_assistant_sources_kind"
         CHECK ("kind" IN ('website', 'text', 'file', 'live', 'site'))`,
    );
    await runner.query(`DROP TABLE "assistant_api_keys"`);
  }
}
