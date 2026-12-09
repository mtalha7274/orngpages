import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-PARTNER-PLAN PK1.1: partner keys our team makes in the admin, the owners' grants that let a partner act for
 * them, and which partner key created each bot (its `botCap`). A project's OrngBot integration may now hold no key of
 * its own (the AI capability uses OrngPages' partner key), and remembers the newest lead it copied (PK3.1). Additive.
 */
export class AssistantPartnerKeys1758000000060 implements MigrationInterface {
  name = 'AssistantPartnerKeys1758000000060';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "assistant_partner_keys" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "userId" uuid NOT NULL,
        "name" text NOT NULL,
        "prefix" text NOT NULL,
        "hash" text NOT NULL,
        "botCap" integer NOT NULL,
        "createdBy" text NOT NULL,
        "lastUsedAt" timestamptz,
        "revokedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_partner_keys" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_assistant_partner_keys_hash" UNIQUE ("hash"),
        CONSTRAINT "CHK_assistant_partner_keys_cap" CHECK ("botCap" >= 0),
        CONSTRAINT "FK_assistant_partner_keys_user"
          FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
    await runner.query(`
      CREATE TABLE "assistant_partner_grants" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "partnerKeyId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "revokedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_partner_grants" PRIMARY KEY ("id"),
        CONSTRAINT "FK_assistant_partner_grants_key"
          FOREIGN KEY ("partnerKeyId") REFERENCES "assistant_partner_keys"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_assistant_partner_grants_user"
          FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )`);
    await runner.query(
      `CREATE UNIQUE INDEX "UQ_assistant_partner_grants_live" ON "assistant_partner_grants" ("partnerKeyId", "userId")
         WHERE "revokedAt" IS NULL`,
    );
    await runner.query(
      `CREATE INDEX "IDX_assistant_partner_grants_user" ON "assistant_partner_grants" ("userId")`,
    );
    await runner.query(`ALTER TABLE "assistant_bots" ADD "partnerKeyId" uuid`);
    await runner.query(
      `ALTER TABLE "assistant_bots" ADD CONSTRAINT "FK_assistant_bots_partner_key"
         FOREIGN KEY ("partnerKeyId") REFERENCES "assistant_partner_keys"("id") ON DELETE SET NULL`,
    );
    for (const column of ['keyVersion', 'iv', 'ciphertext', 'authTag', 'keyHint']) {
      // eslint-disable-next-line no-await-in-loop -- one ALTER at a time on one table
      await runner.query(
        `ALTER TABLE "project_integrations" ALTER COLUMN "${column}" DROP NOT NULL`,
      );
    }
    await runner.query(`ALTER TABLE "project_integrations" ADD "leadsSyncedAt" timestamptz`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DELETE FROM "project_integrations" WHERE "ciphertext" IS NULL`);
    await runner.query(`ALTER TABLE "project_integrations" DROP COLUMN "leadsSyncedAt"`);
    for (const column of ['keyVersion', 'iv', 'ciphertext', 'authTag', 'keyHint']) {
      // eslint-disable-next-line no-await-in-loop -- one ALTER at a time on one table
      await runner.query(
        `ALTER TABLE "project_integrations" ALTER COLUMN "${column}" SET NOT NULL`,
      );
    }
    await runner.query(
      `ALTER TABLE "assistant_bots" DROP CONSTRAINT "FK_assistant_bots_partner_key"`,
    );
    await runner.query(`ALTER TABLE "assistant_bots" DROP COLUMN "partnerKeyId"`);
    await runner.query(`DROP TABLE "assistant_partner_grants"`);
    await runner.query(`DROP TABLE "assistant_partner_keys"`);
  }
}
