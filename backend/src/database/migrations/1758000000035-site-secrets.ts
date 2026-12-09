import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DYNAMIC-SITES-PLAN §16, DY4.1–DY4.6: owners' secrets (their Stripe keys, encrypted; no grant to the app role), their
 * audit trail, the Stripe connection summary on the project (no keys; the `apps` process may read it), and the payment
 * events already handled (app role, RLS) so a replayed webhook changes nothing.
 */
export class SiteSecrets1758000000035 implements MigrationInterface {
  name = 'SiteSecrets1758000000035';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "site_secrets" (
      "id" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "name" text NOT NULL,
      "keyVersion" text NOT NULL,
      "iv" bytea NOT NULL,
      "ciphertext" bytea NOT NULL,
      "authTag" bytea NOT NULL,
      "hint" text NOT NULL,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_site_secrets" PRIMARY KEY ("id"),
      CONSTRAINT "FK_site_secrets_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_site_secrets_name" ON "site_secrets" ("projectId", "name")`,
    );
    await queryRunner.query(`CREATE TABLE "site_secret_events" (
      "id" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "name" text NOT NULL,
      "action" text NOT NULL,
      "actor" text NOT NULL,
      "detail" text,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_site_secret_events" PRIMARY KEY ("id"),
      CONSTRAINT "FK_site_secret_events_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "site_secret_events_action" CHECK ("action" IN ('ADD', 'REPLACE', 'DELETE', 'FAILED_USE', 'ROTATE'))
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_site_secret_events_project" ON "site_secret_events" ("projectId", "createdAt")`,
    );
    // §3.4: the app role never gets these, whatever else it's granted later.
    await queryRunner.query(
      `REVOKE ALL ON "site_secrets", "site_secret_events" FROM orngpages_app`,
    );

    await queryRunner.query(`CREATE TABLE "app_payment_events" (
      "id" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "env" text NOT NULL,
      "provider" text NOT NULL,
      "eventId" text NOT NULL,
      "type" text NOT NULL,
      "orderId" uuid,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "PK_app_payment_events" PRIMARY KEY ("id"),
      CONSTRAINT "FK_app_payment_events_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "app_payment_events_env" CHECK ("env" IN ('live', 'preview'))
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_app_payment_events_event" ON "app_payment_events" ("provider", "eventId")`,
    );
    const scope = `"projectId" = NULLIF(current_setting('orngpages.project_id', true), '')::uuid
          AND "env" = current_setting('orngpages.env', true)`;
    await queryRunner.query(
      [
        `GRANT SELECT, INSERT ON "app_payment_events" TO orngpages_app`,
        `ALTER TABLE "app_payment_events" ENABLE ROW LEVEL SECURITY`,
        `CREATE POLICY "app_payment_events_app_scope" ON "app_payment_events" TO orngpages_app USING (${scope}) WITH CHECK (${scope})`,
      ].join(';\n'),
    );

    // DY4.6: paid with a test key (no real money moved); null for pay-later orders.
    await queryRunner.query(`ALTER TABLE "app_orders" ADD "paymentLivemode" boolean`);
    // DY4.5: card orders holding stock, for the expiry sweep.
    await queryRunner.query(
      `CREATE INDEX "IDX_app_orders_reserved" ON "app_orders" ("reservedUntil") WHERE "paymentStatus" = 'PENDING'`,
    );

    await queryRunner.query(`ALTER TABLE "projects" ADD "cardPayments" jsonb`);
    await queryRunner.query(`GRANT SELECT ("cardPayments") ON "projects" TO orngpages_app`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`REVOKE SELECT ("cardPayments") ON "projects" FROM orngpages_app`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "cardPayments"`);
    await queryRunner.query(`DROP INDEX "IDX_app_orders_reserved"`);
    await queryRunner.query(`ALTER TABLE "app_orders" DROP COLUMN "paymentLivemode"`);
    await queryRunner.query(`DROP TABLE "app_payment_events"`);
    await queryRunner.query(`DROP TABLE "site_secret_events"`);
    await queryRunner.query(`DROP TABLE "site_secrets"`);
  }
}
