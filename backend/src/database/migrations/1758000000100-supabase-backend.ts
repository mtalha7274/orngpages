import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * EXTERNAL-BACKEND-PLAN section 2: owners' own Supabase projects. Additive: four new, empty tables. The approval goes
 * with its account; a project's backend, its changes and its checklist go with the project.
 */
export class SupabaseBackend1758000000100 implements MigrationInterface {
  name = 'SupabaseBackend1758000000100';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "supabase_connections" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "userId" uuid NOT NULL,
        "organizationSlug" text NOT NULL,
        "organizationName" text NOT NULL,
        "keyVersion" text NOT NULL,
        "iv" bytea NOT NULL,
        "ciphertext" bytea NOT NULL,
        "authTag" bytea NOT NULL,
        "status" text NOT NULL DEFAULT 'ok',
        CONSTRAINT "PK_supabase_connections" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_supabase_connections_status" CHECK ("status" IN ('ok', 'revoked')),
        CONSTRAINT "FK_supabase_connections_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_supabase_connections_user_org" ON "supabase_connections" ("userId", "organizationSlug")`,
    );
    await runner.query(
      `CREATE TABLE "project_backends" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "projectId" uuid NOT NULL,
        "connectionId" uuid,
        "ref" text NOT NULL,
        "name" text NOT NULL,
        "region" text,
        "status" text NOT NULL DEFAULT 'starting',
        "startingSince" TIMESTAMP WITH TIME ZONE,
        "publishableKey" text,
        "freePlan" boolean,
        "lastCheckedAt" TIMESTAMP WITH TIME ZONE,
        "lastError" text,
        "addresses" jsonb NOT NULL DEFAULT '[]',
        "nextCheckAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "rulesCheckedAt" TIMESTAMP WITH TIME ZONE,
        "reported" jsonb NOT NULL DEFAULT '[]',
        CONSTRAINT "PK_project_backends" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_project_backends_ref" CHECK ("ref" ~ '^[a-z]{20}$'),
        CONSTRAINT "CHK_project_backends_status" CHECK ("status" IN
          ('starting', 'ready', 'paused', 'revoked', 'unreachable', 'gone', 'failed')),
        CONSTRAINT "FK_project_backends_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_project_backends_connection" FOREIGN KEY ("connectionId")
          REFERENCES "supabase_connections"("id") ON DELETE SET NULL
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_project_backends_project" ON "project_backends" ("projectId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_backends_connection" ON "project_backends" ("connectionId")`,
    );
    await runner.query(`CREATE INDEX "IDX_project_backends_ref" ON "project_backends" ("ref")`);
    await runner.query(
      `CREATE INDEX "IDX_project_backends_next_check" ON "project_backends" ("nextCheckAt")`,
    );
    // EB6.2: a live app's backend is paused, gone or open to strangers.
    await runner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'BACKEND_ALERT'`,
    );
    await runner.query(
      `CREATE TABLE "backend_changes" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "projectId" uuid NOT NULL,
        "ref" text NOT NULL,
        "kind" text NOT NULL,
        "name" text NOT NULL,
        "summary" text NOT NULL,
        "status" text NOT NULL,
        "sql" text,
        "rollback" text,
        "sha256" text NOT NULL,
        "risks" jsonb NOT NULL DEFAULT '[]',
        "payload" jsonb NOT NULL DEFAULT '{}',
        "error" text,
        "grantId" uuid,
        "clientName" text,
        "actorUserId" uuid,
        "logEntryId" uuid,
        "decidedBy" uuid,
        "decidedAt" TIMESTAMP WITH TIME ZONE,
        "expiresAt" TIMESTAMP WITH TIME ZONE,
        "appliedAt" TIMESTAMP WITH TIME ZONE,
        "idempotencyKey" text,
        "saved" boolean NOT NULL DEFAULT false,
        CONSTRAINT "PK_backend_changes" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_backend_changes_kind" CHECK ("kind" IN ('migration', 'function', 'sign_in')),
        CONSTRAINT "CHK_backend_changes_status" CHECK ("status" IN
          ('waiting', 'running', 'applied', 'failed', 'declined', 'expired')),
        CONSTRAINT "FK_backend_changes_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_backend_changes_grant" FOREIGN KEY ("grantId") REFERENCES "mcp_grants"("id") ON DELETE SET NULL
      )`,
    );
    await runner.query(
      `CREATE INDEX "IDX_backend_changes_project" ON "backend_changes" ("projectId", "id")`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_backend_changes_key" ON "backend_changes" ("projectId", "idempotencyKey")`,
    );
    // The finishing job's question: changes still running, or run without their file saved.
    await runner.query(
      `CREATE INDEX "IDX_backend_changes_unfinished" ON "backend_changes" ("updatedAt")
        WHERE "status" = 'running' OR ("status" = 'applied' AND NOT "saved")`,
    );
    await runner.query(
      `CREATE TABLE "backend_steps" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "projectId" uuid NOT NULL,
        "key" text NOT NULL,
        "title" text NOT NULL,
        "steps" jsonb NOT NULL DEFAULT '[]',
        "values" jsonb NOT NULL DEFAULT '[]',
        "url" text,
        "secretName" text,
        "clientName" text,
        "doneAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_backend_steps" PRIMARY KEY ("id"),
        CONSTRAINT "FK_backend_steps_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_backend_steps_key" ON "backend_steps" ("projectId", "key")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_backend_steps_project" ON "backend_steps" ("projectId", "id")`,
    );
    // EB4.5: a key sent to the backend its functions run on is recorded like every other use.
    await runner.query(
      `ALTER TABLE "site_secret_events" DROP CONSTRAINT "site_secret_events_action"`,
    );
    await runner.query(
      `ALTER TABLE "site_secret_events" ADD CONSTRAINT "site_secret_events_action"
        CHECK ("action" IN ('ADD', 'REPLACE', 'DELETE', 'FAILED_USE', 'ROTATE', 'SEND'))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    // The BACKEND_ALERT value stays (Postgres can't drop an enum value); its rows go.
    await runner.query(`DELETE FROM "notifications" WHERE "type" = 'BACKEND_ALERT'`);
    await runner.query(`DELETE FROM "site_secret_events" WHERE "action" = 'SEND'`);
    await runner.query(
      `ALTER TABLE "site_secret_events" DROP CONSTRAINT "site_secret_events_action"`,
    );
    await runner.query(
      `ALTER TABLE "site_secret_events" ADD CONSTRAINT "site_secret_events_action"
        CHECK ("action" IN ('ADD', 'REPLACE', 'DELETE', 'FAILED_USE', 'ROTATE'))`,
    );
    await runner.query(`DROP TABLE "backend_steps"`);
    await runner.query(`DROP TABLE "backend_changes"`);
    await runner.query(`DROP TABLE "project_backends"`);
    await runner.query(`DROP TABLE "supabase_connections"`);
  }
}
