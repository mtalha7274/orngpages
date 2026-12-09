import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * STORE-RETURN-PLAN: the built-in store on every paid plan. Additive.
 * - `app_orders."paymentMethod"` (SR8): cash on delivery or pickup, bank transfer and the owner's own method join pay
 *   later (orders from before) and card.
 * - `orngpages_owner_orders_month(project)` (SR0.3): live orders this calendar month (UTC) across all the owner's
 *   projects, for the account's orders ceiling. Like `orngpages_owner_usage` (047) it sets the project scope per
 *   project so the forced RLS on `app_orders` still binds it, and returns one count and nothing else.
 */
export class StoreReturn1758000000048 implements MigrationInterface {
  name = 'StoreReturn1758000000048';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE app_orders DROP CONSTRAINT IF EXISTS "app_orders_payment_method"`,
    );
    await runner.query(
      `ALTER TABLE app_orders ADD CONSTRAINT "app_orders_payment_method"
         CHECK ("paymentMethod" IN ('CASH', 'BANK_TRANSFER', 'OWN', 'PAY_LATER', 'STRIPE'))`,
    );

    await runner.query(`
      CREATE OR REPLACE FUNCTION orngpages_owner_orders_month(p_project uuid) RETURNS bigint
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
      DECLARE
        total bigint := 0;
        part bigint;
        pid uuid;
        owner uuid;
        prev_project text := current_setting('orngpages.project_id', true);
        prev_env text := current_setting('orngpages.env', true);
      BEGIN
        SELECT q."userId" INTO owner FROM projects q WHERE q.id = p_project;
        IF owner IS NULL THEN
          RETURN 0;
        END IF;
        FOR pid IN
          SELECT p.id FROM projects p WHERE p."userId" = owner AND p."deletedAt" IS NULL
        LOOP
          PERFORM set_config('orngpages.project_id', pid::text, true);
          PERFORM set_config('orngpages.env', 'live', true);
          SELECT count(*) INTO part FROM app_orders o
           WHERE o."projectId" = pid AND o.env = 'live'
             AND o."createdAt" >= date_trunc('month', now(), 'UTC');
          total := total + part;
        END LOOP;
        PERFORM set_config('orngpages.project_id', COALESCE(prev_project, ''), true);
        PERFORM set_config('orngpages.env', COALESCE(prev_env, ''), true);
        RETURN total;
      END
      $fn$`);
    await runner.query(`REVOKE ALL ON FUNCTION orngpages_owner_orders_month(uuid) FROM PUBLIC`);
    await runner.query(
      `GRANT EXECUTE ON FUNCTION orngpages_owner_orders_month(uuid) TO orngpages_app`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP FUNCTION IF EXISTS orngpages_owner_orders_month(uuid)`);
    await runner.query(
      `ALTER TABLE app_orders DROP CONSTRAINT IF EXISTS "app_orders_payment_method"`,
    );
    await runner.query(
      `ALTER TABLE app_orders ADD CONSTRAINT "app_orders_payment_method"
         CHECK ("paymentMethod" IN ('PAY_LATER', 'STRIPE'))`,
    );
  }
}
