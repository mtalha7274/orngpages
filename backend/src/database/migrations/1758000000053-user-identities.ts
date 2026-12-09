import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ANALYTICS-SEO-PLAN AS8.2: Sign in with Google. An account may have no password (it signs in with Google), and each
 * Google account is linked by its stable id (`sub`), never by email alone.
 */
export class UserIdentities1758000000053 implements MigrationInterface {
  name = 'UserIdentities1758000000053';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE "users" ALTER COLUMN "passwordHash" DROP NOT NULL`);
    await runner.query(`
      CREATE TABLE "user_identities" (
        "id" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "provider" text NOT NULL,
        "subject" text NOT NULL,
        "email" text NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "lastUsedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_identities" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_user_identities_provider_subject" UNIQUE ("provider", "subject"),
        CONSTRAINT "UQ_user_identities_user_provider" UNIQUE ("userId", "provider"),
        CONSTRAINT "CHK_user_identities_provider" CHECK ("provider" IN ('google')),
        CONSTRAINT "FK_user_identities_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE "user_identities"`);
    await runner.query(`DELETE FROM "users" WHERE "passwordHash" IS NULL`);
    await runner.query(`ALTER TABLE "users" ALTER COLUMN "passwordHash" SET NOT NULL`);
  }
}
