import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CODE-EXPORT-PLAN CE5.1: GitHub sync. The user's app installations, their sealed GitHub authorisation, and each
 * project's link to one repo, plus the owner's notice when pushes stop. Additive: nothing is linked until an owner
 * connects GitHub, and with the app's env unset nothing reads these.
 */
export class GitHub1758000000067 implements MigrationInterface {
  name = 'GitHub1758000000067';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE TABLE "github_installations" (
        "id" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "installationId" bigint NOT NULL,
        "accountLogin" text NOT NULL,
        "accountType" text NOT NULL,
        "suspendedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_github_installations" PRIMARY KEY ("id"),
        CONSTRAINT "FK_github_installations_user"
          FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_github_installations_user_installation"
        ON "github_installations" ("userId", "installationId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_github_installations_installation" ON "github_installations" ("installationId")`,
    );

    await runner.query(
      `CREATE TABLE "github_user_tokens" (
        "id" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "githubUserId" bigint NOT NULL,
        "githubLogin" text NOT NULL,
        "keyVersion" text NOT NULL,
        "iv" bytea NOT NULL,
        "ciphertext" bytea NOT NULL,
        "authTag" bytea NOT NULL,
        "refreshExpiresAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_github_user_tokens" PRIMARY KEY ("id"),
        CONSTRAINT "FK_github_user_tokens_user"
          FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_github_user_tokens_user" ON "github_user_tokens" ("userId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_github_user_tokens_github_user" ON "github_user_tokens" ("githubUserId")`,
    );

    await runner.query(
      `CREATE TABLE "project_github_links" (
        "id" uuid NOT NULL,
        "projectId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "githubUserId" bigint NOT NULL,
        "githubLogin" text NOT NULL,
        "installationId" bigint NOT NULL,
        "repoId" bigint NOT NULL,
        "repoFullName" text NOT NULL,
        "defaultBranch" text NOT NULL,
        "private" boolean NOT NULL DEFAULT true,
        "status" text NOT NULL DEFAULT 'active',
        "errorCode" text,
        "lastError" text,
        "notifiedErrorCode" text,
        "lastPushedVersionId" uuid,
        "lastCommitSha" text,
        "lastPushedAt" TIMESTAMP WITH TIME ZONE,
        "lastPushedPaths" jsonb NOT NULL DEFAULT '[]',
        "accessCheckedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_project_github_links" PRIMARY KEY ("id"),
        CONSTRAINT "FK_project_github_links_project"
          FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_project_github_links_user"
          FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_project_github_links_project" ON "project_github_links" ("projectId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_github_links_installation" ON "project_github_links" ("installationId")`,
    );
    await runner.query(
      `CREATE INDEX "IDX_project_github_links_repo" ON "project_github_links" ("repoId")`,
    );

    await runner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'GITHUB_SYNC_FAILED'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    // The GITHUB_SYNC_FAILED value stays (Postgres can't drop an enum value); its rows go.
    await runner.query(`DELETE FROM "notifications" WHERE "type" = 'GITHUB_SYNC_FAILED'`);
    await runner.query(`DROP TABLE "project_github_links"`);
    await runner.query(`DROP TABLE "github_user_tokens"`);
    await runner.query(`DROP TABLE "github_installations"`);
  }
}
