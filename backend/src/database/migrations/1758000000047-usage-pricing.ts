import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * USAGE-PRICING-PLAN: plans limit usage for the whole account, not each project. Additive.
 * - `subscriptions."legacyPricing"` (UP0.7): every paid Starter or Pro subscription that exists now was bought at the
 *   old prices, so it keeps them and its old monthly credits. New subscriptions default to today's, and so do plans our
 *   team gave (nothing is paid for them).
 * - `orngpages_owner_usage(project, env, kind)` (UP0.2): records, users or file bytes across all the owner's projects
 *   in one env, for the account pools. Like `orngpages_owner_live_storage` (migration 045) it sets the project scope
 *   per project so the forced RLS on the app tables still binds it, and returns one total and nothing else. Live
 *   storage also counts the owner's own photos (assets), which share the plan's storage.
 */
export class UsagePricing1758000000047 implements MigrationInterface {
  name = 'UsagePricing1758000000047';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS "legacyPricing" boolean NOT NULL DEFAULT false`,
    );
    await runner.query(
      `UPDATE subscriptions SET "legacyPricing" = true WHERE plan IN ('starter', 'pro') AND source = 'paid'`,
    );

    await runner.query(`
      CREATE OR REPLACE FUNCTION orngpages_owner_usage(p_project uuid, p_env text, p_kind text) RETURNS bigint
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
      DECLARE
        total bigint := 0;
        part bigint;
        pid uuid;
        owner uuid;
        prev_project text := current_setting('orngpages.project_id', true);
        prev_env text := current_setting('orngpages.env', true);
      BEGIN
        IF p_env NOT IN ('live', 'preview') OR p_kind NOT IN ('records', 'accounts', 'storage') THEN
          RAISE EXCEPTION 'orngpages_owner_usage: unknown env or kind';
        END IF;
        SELECT q."userId" INTO owner FROM projects q WHERE q.id = p_project;
        IF owner IS NULL THEN
          RETURN 0;
        END IF;
        FOR pid IN
          SELECT p.id FROM projects p WHERE p."userId" = owner AND p."deletedAt" IS NULL
        LOOP
          PERFORM set_config('orngpages.project_id', pid::text, true);
          PERFORM set_config('orngpages.env', p_env, true);
          IF p_kind = 'records' THEN
            SELECT count(*) INTO part FROM app_records r
             WHERE r."projectId" = pid AND r.env = p_env AND r."deletedAt" IS NULL;
          ELSIF p_kind = 'accounts' THEN
            SELECT count(*) INTO part FROM app_runtime_state s
             WHERE s."projectId" = pid AND s.env = p_env AND s.kind = 'user' AND s."expiresAt" IS NULL;
          ELSE
            SELECT COALESCE(SUM((s.value->>'size')::bigint), 0) INTO part FROM app_runtime_state s
             WHERE s."projectId" = pid AND s.env = p_env AND s.kind = 'file';
          END IF;
          total := total + part;
        END LOOP;
        IF p_kind = 'storage' AND p_env = 'live' THEN
          SELECT total + COALESCE(SUM(a."sizeBytes"), 0) INTO total
            FROM assets a JOIN projects p ON p.id = a."projectId"
           WHERE p."userId" = owner AND p."deletedAt" IS NULL AND a.status <> 'FAILED';
        END IF;
        PERFORM set_config('orngpages.project_id', COALESCE(prev_project, ''), true);
        PERFORM set_config('orngpages.env', COALESCE(prev_env, ''), true);
        RETURN total;
      END
      $fn$`);
    await runner.query(
      `REVOKE ALL ON FUNCTION orngpages_owner_usage(uuid, text, text) FROM PUBLIC`,
    );
    await runner.query(
      `GRANT EXECUTE ON FUNCTION orngpages_owner_usage(uuid, text, text) TO orngpages_app`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP FUNCTION IF EXISTS orngpages_owner_usage(uuid, text, text)`);
    await runner.query(`ALTER TABLE subscriptions DROP COLUMN IF EXISTS "legacyPricing"`);
  }
}
