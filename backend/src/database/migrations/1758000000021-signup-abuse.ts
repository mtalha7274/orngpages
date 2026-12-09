import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * docs/archive/SIGNUP-ABUSE-PLAN.md: normalized emails (S4.2), welcome grants that outlive the account (S4.3), held-back
 * welcome credits and flags (S1.2, S3.5), and the refused-signup log (S8.1).
 *
 * Existing accounts keep `welcomeCreditsAt`; no `welcome_grants` rows are backfilled (the hash needs the app's
 * secret, and this ships before launch).
 */
export class SignupAbuse1758000000021 implements MigrationInterface {
  name = 'SignupAbuse1758000000021';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD "emailNormalized" citext`);
    // Same rule as `normalizeEmail` (packages/shared/src/auth): Gmail drops dots and +tags; others are lowercased.
    await queryRunner.query(`
      UPDATE "users" SET "emailNormalized" = CASE
        WHEN split_part(lower("email"), '@', 2) IN ('gmail.com', 'googlemail.com')
          THEN replace(split_part(split_part(lower("email"), '@', 1), '+', 1), '.', '') || '@gmail.com'
        ELSE lower("email")
      END`);
    const clashes = await queryRunner.query(
      `SELECT "emailNormalized", string_agg("email"::text, ', ') AS emails FROM "users"
        GROUP BY "emailNormalized" HAVING COUNT(*) > 1`,
    );
    if (clashes.length > 0) {
      throw new Error(
        `Accounts share one inbox after normalization; merge or delete one of each, then rerun: ${(
          clashes as { emails: string }[]
        )
          .map((row) => row.emails)
          .join(' | ')}`,
      );
    }
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "emailNormalized" SET NOT NULL`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_users_email_normalized" ON "users" ("emailNormalized")`,
    );
    await queryRunner.query(`ALTER TABLE "users" ADD "signupIpHash" text`);
    await queryRunner.query(`ALTER TABLE "users" ADD "welcomeWithheldAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "users" ADD "flaggedAt" TIMESTAMP WITH TIME ZONE`);
    await queryRunner.query(`ALTER TABLE "users" ADD "flagReason" text`);

    await queryRunner.query(`
      CREATE TABLE "welcome_grants" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "emailHash" character varying NOT NULL,
        "ipHash" text,
        CONSTRAINT "PK_welcome_grants" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_welcome_grants_email" ON "welcome_grants" ("emailHash")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_welcome_grants_ip_created" ON "welcome_grants" ("ipHash", "createdAt")`,
    );

    await queryRunner.query(
      `CREATE TYPE "public"."signup_blocks_reason_enum" AS ENUM('captcha', 'ip_rate_limit', 'disposable', 'no_mx', 'welcome_withheld')`,
    );
    await queryRunner.query(`
      CREATE TABLE "signup_blocks" (
        "id" uuid NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "reason" "public"."signup_blocks_reason_enum" NOT NULL,
        "emailDomain" text,
        "ipHash" text,
        CONSTRAINT "PK_signup_blocks" PRIMARY KEY ("id")
      )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_signup_blocks_created" ON "signup_blocks" ("createdAt")`,
    );
    // S7.1: the hourly cleanup looks for old unverified accounts.
    await queryRunner.query(
      `CREATE INDEX "IDX_users_unverified_created" ON "users" ("createdAt") WHERE "emailVerifiedAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_users_unverified_created"`);
    await queryRunner.query(`DROP TABLE "signup_blocks"`);
    await queryRunner.query(`DROP TYPE "public"."signup_blocks_reason_enum"`);
    await queryRunner.query(`DROP TABLE "welcome_grants"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "flagReason"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "flaggedAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "welcomeWithheldAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "signupIpHash"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_users_email_normalized"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "emailNormalized"`);
  }
}
