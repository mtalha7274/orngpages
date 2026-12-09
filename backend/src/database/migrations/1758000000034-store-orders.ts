import { MigrationInterface, QueryRunner } from 'typeorm';

const ORDER_TABLES = ['app_orders', 'app_order_lines', 'app_order_counters'];

/**
 * DYNAMIC-SITES-PLAN DY3.1: pay-later orders. Orders and their lines (copied at order time, so later product edits never
 * change an old order), a per-site order-number counter (#1001…, on the app role, which can't update `projects`), and
 * the owner's store settings on the project.
 *
 * Also the column grants the `apps` process needs to resolve hosts as `orngpages_app`: a few public columns of
 * projects, deployments, domain connections, users and subscriptions, and nothing secret (no leads-link token, no
 * contact details, no billing ids).
 */
export class StoreOrders1758000000034 implements MigrationInterface {
  name = 'StoreOrders1758000000034';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "app_orders" (
      "id" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "env" text NOT NULL,
      "number" integer NOT NULL,
      "status" text NOT NULL DEFAULT 'NEW',
      "paymentStatus" text NOT NULL DEFAULT 'UNPAID',
      "paymentMethod" text NOT NULL DEFAULT 'PAY_LATER',
      "confirmedAt" TIMESTAMP WITH TIME ZONE,
      "confirmExpiresAt" TIMESTAMP WITH TIME ZONE,
      "stockTakenAt" TIMESTAMP WITH TIME ZONE,
      "currency" character(3) NOT NULL,
      "subtotal" integer NOT NULL,
      "shippingFee" integer NOT NULL DEFAULT 0,
      "tax" integer NOT NULL DEFAULT 0,
      "taxMode" text NOT NULL DEFAULT 'none',
      "total" integer NOT NULL,
      "fulfilment" text NOT NULL,
      "customerName" text NOT NULL,
      "customerEmail" citext NOT NULL,
      "customerPhone" text,
      "address" jsonb,
      "note" text,
      "accessTokenHash" text NOT NULL,
      "contactId" uuid,
      "stripeSessionId" text,
      "stripePaymentIntentId" text,
      "reservedUntil" TIMESTAMP WITH TIME ZONE,
      "cancelReason" text,
      "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "readyAt" TIMESTAMP WITH TIME ZONE,
      "completedAt" TIMESTAMP WITH TIME ZONE,
      "cancelledAt" TIMESTAMP WITH TIME ZONE,
      CONSTRAINT "PK_app_orders" PRIMARY KEY ("id"),
      CONSTRAINT "FK_app_orders_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "app_orders_env" CHECK ("env" IN ('live', 'preview')),
      CONSTRAINT "app_orders_status" CHECK ("status" IN ('NEW', 'READY', 'COMPLETED', 'CANCELLED')),
      CONSTRAINT "app_orders_payment_status" CHECK ("paymentStatus" IN ('UNPAID', 'PENDING', 'PAID', 'REFUNDED', 'EXPIRED')),
      CONSTRAINT "app_orders_payment_method" CHECK ("paymentMethod" IN ('PAY_LATER', 'STRIPE')),
      CONSTRAINT "app_orders_fulfilment" CHECK ("fulfilment" IN ('PICKUP', 'DELIVERY', 'SHIPPING')),
      CONSTRAINT "app_orders_money" CHECK ("subtotal" >= 0 AND "shippingFee" >= 0 AND "tax" >= 0 AND "total" = "subtotal" + "shippingFee" + "tax")
    )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_app_orders_number" ON "app_orders" ("projectId", "env", "number")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_orders_status" ON "app_orders" ("projectId", "env", "status", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_orders_unconfirmed" ON "app_orders" ("confirmExpiresAt") WHERE "confirmedAt" IS NULL AND "confirmExpiresAt" IS NOT NULL`,
    );

    await queryRunner.query(`CREATE TABLE "app_order_lines" (
      "id" uuid NOT NULL,
      "orderId" uuid NOT NULL,
      "projectId" uuid NOT NULL,
      "env" text NOT NULL,
      "productId" uuid NOT NULL,
      "variantId" uuid,
      "name" text NOT NULL,
      "optionsLabel" text NOT NULL DEFAULT '',
      "unitPrice" integer NOT NULL,
      "quantity" integer NOT NULL,
      "lineTotal" integer NOT NULL,
      "position" integer NOT NULL DEFAULT 0,
      CONSTRAINT "PK_app_order_lines" PRIMARY KEY ("id"),
      CONSTRAINT "FK_app_order_lines_order" FOREIGN KEY ("orderId") REFERENCES "app_orders"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_app_order_lines_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "app_order_lines_env" CHECK ("env" IN ('live', 'preview')),
      CONSTRAINT "app_order_lines_amounts" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "lineTotal" = "unitPrice" * "quantity")
    )`);
    await queryRunner.query(
      `CREATE INDEX "IDX_app_order_lines_order" ON "app_order_lines" ("orderId")`,
    );

    await queryRunner.query(`CREATE TABLE "app_order_counters" (
      "projectId" uuid NOT NULL,
      "env" text NOT NULL,
      "next" integer NOT NULL DEFAULT 1001,
      CONSTRAINT "PK_app_order_counters" PRIMARY KEY ("projectId", "env"),
      CONSTRAINT "FK_app_order_counters_project" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE,
      CONSTRAINT "app_order_counters_env" CHECK ("env" IN ('live', 'preview'))
    )`);

    await queryRunner.query(`ALTER TABLE "projects" ADD "storeSettings" jsonb`);
    // DY3.7: the owner's new-order alert (bell, email, push).
    await queryRunner.query(
      `ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'NEW_ORDER'`,
    );

    const scope = `"projectId" = NULLIF(current_setting('orngpages.project_id', true), '')::uuid
          AND "env" = current_setting('orngpages.env', true)`;
    await queryRunner.query(
      ORDER_TABLES.flatMap((table) => [
        `GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO orngpages_app`,
        `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`,
        `CREATE POLICY "${table}_app_scope" ON "${table}" TO orngpages_app USING (${scope}) WITH CHECK (${scope})`,
      ]).join(';\n'),
    );
    // Host resolution and the store's settings in the apps process (reads only; RLS isn't on these tables, so only
    // public or harmless columns are granted).
    await queryRunner.query(
      [
        `GRANT SELECT ("id", "slug", "status", "customDomain", "activeDeploymentId", "deletedAt", "userId", "storeSettings", "siteSettings") ON "projects" TO orngpages_app`,
        `GRANT SELECT ("id", "projectId", "storagePrefix", "contentPrefix", "dataRevision", "appDefinition") ON "deployments" TO orngpages_app`,
        `GRANT SELECT ("id", "projectId", "hostname", "apexHostname", "status", "redirectApexToWww") ON "domain_connections" TO orngpages_app`,
        `GRANT SELECT ("id", "appsEnabledAt", "suspendedAt") ON "users" TO orngpages_app`,
        `GRANT SELECT ("userId", "plan", "status", "endsAt", "pastDueSince") ON "subscriptions" TO orngpages_app`,
      ].join(';\n'),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      [
        `REVOKE SELECT ON "projects" FROM orngpages_app`,
        `REVOKE SELECT ON "deployments" FROM orngpages_app`,
        `REVOKE SELECT ON "domain_connections" FROM orngpages_app`,
        `REVOKE SELECT ON "users" FROM orngpages_app`,
        `REVOKE SELECT ON "subscriptions" FROM orngpages_app`,
      ].join(';\n'),
    );
    // The NEW_ORDER notification type stays (Postgres can't drop an enum value); nothing uses it after this.
    await queryRunner.query(`DELETE FROM "notifications" WHERE "type" = 'NEW_ORDER'`);
    await queryRunner.query(`ALTER TABLE "projects" DROP COLUMN "storeSettings"`);
    await queryRunner.query(`DROP TABLE "app_order_counters"`);
    await queryRunner.query(`DROP TABLE "app_order_lines"`);
    await queryRunner.query(`DROP TABLE "app_orders"`);
  }
}
