import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ORNGBOT-CONNECT-PLAN OC1.1: platforms registered for "Connect with OrngBot", and the keys they got marked with them.
 * OC0.2: projects whose chatbot OrngPages made with its partner key (no key of the owner's) are switched off: their
 * connection goes and the Chatbot capability with it. Production never had the partner key, so this only touches dev.
 */
export class OrngBotConnect1758000000088 implements MigrationInterface {
  name = 'OrngBotConnect1758000000088';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "assistant_oauth_clients" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "clientId" text NOT NULL,
        "name" text NOT NULL,
        "redirectUris" text[] NOT NULL,
        "clientUri" text,
        "lastUsedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_assistant_oauth_clients" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_assistant_oauth_clients_clientId" UNIQUE ("clientId")
      )`);
    await runner.query(`
      ALTER TABLE "assistant_api_keys" ADD COLUMN "oauthClientId" uuid,
        ADD CONSTRAINT "FK_assistant_api_keys_oauth_client" FOREIGN KEY ("oauthClientId")
          REFERENCES "assistant_oauth_clients"("id") ON DELETE SET NULL`);
    await runner.query(`
      UPDATE "projects" SET "capabilities" = array_remove("capabilities", 'chatbot')
       WHERE "id" IN (SELECT "projectId" FROM "project_integrations"
                       WHERE "kind" = 'orngbot' AND "ciphertext" IS NULL)`);
    await runner.query(
      `DELETE FROM "project_integrations" WHERE "kind" = 'orngbot' AND "ciphertext" IS NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    // The switched-off connections aren't brought back (their bots stay in the owners' accounts).
    await runner.query(
      `ALTER TABLE "assistant_api_keys" DROP CONSTRAINT "FK_assistant_api_keys_oauth_client"`,
    );
    await runner.query(`ALTER TABLE "assistant_api_keys" DROP COLUMN "oauthClientId"`);
    await runner.query(`DROP TABLE "assistant_oauth_clients"`);
  }
}
