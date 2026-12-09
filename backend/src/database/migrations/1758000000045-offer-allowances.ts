import { MigrationInterface, QueryRunner } from 'typeorm';

const SCOPE = `"projectId" = NULLIF(current_setting('orngpages.project_id', true), '')::uuid
          AND "env" = current_setting('orngpages.env', true)`;

/**
 * OFFER-PLAN: what the plans include, enforced. Additive.
 * - `orngpages_owner_live_storage(project)` (OF3.6): the owner's live file storage across all their projects. The app
 *   role sees one project at a time, so it asks this function for that one total and nothing else. It sets the
 *   project scope per project so `app_runtime_state`'s forced RLS still binds it.
 * - `app_email_log` (OF3.3): one row per email a live app sends (sign-in links, order emails). The app role may only
 *   insert rows for its own project; the worker meters them per account and month into `app_email_months`.
 * - `users."creditsEmailDebt"` (OF5.7): the part of `creditsDebt` from emails sent with no credits left.
 * - `projects."appCeiling*"` (OF6.4): a live project at a safety ceiling, found by the worker, for the admin.
 * - `allowance_notices` (OF3.4): which 80% / 100% warnings an owner has had.
 * - `users."lastActiveAt"`, `"planEndedAt"`, `"deletionDueAt"`, `"deletionNoticeDays"`, `"deletionReason"` (OF7):
 *   when projects are deleted after a plan ends (90 days) or on an inactive Free account (12 months).
 * - The app role may read `projects.name`: sign-in emails are sent as the app (its name), and the `apps` process
 *   runs as that role in production.
 */
export class OfferAllowances1758000000045 implements MigrationInterface {
  name = 'OfferAllowances1758000000045';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE OR REPLACE FUNCTION orngpages_owner_live_storage(p_project uuid) RETURNS bigint
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
      DECLARE
        total bigint := 0;
        part bigint;
        pid uuid;
        prev_project text := current_setting('orngpages.project_id', true);
        prev_env text := current_setting('orngpages.env', true);
      BEGIN
        FOR pid IN
          SELECT p.id FROM projects p
           WHERE p."userId" = (SELECT q."userId" FROM projects q WHERE q.id = p_project)
             AND p."deletedAt" IS NULL
        LOOP
          PERFORM set_config('orngpages.project_id', pid::text, true);
          PERFORM set_config('orngpages.env', 'live', true);
          SELECT COALESCE(SUM((s.value->>'size')::bigint), 0) INTO part
            FROM app_runtime_state s
           WHERE s."projectId" = pid AND s.env = 'live' AND s.kind = 'file';
          total := total + part;
        END LOOP;
        PERFORM set_config('orngpages.project_id', COALESCE(prev_project, ''), true);
        PERFORM set_config('orngpages.env', COALESCE(prev_env, ''), true);
        RETURN total;
      END
      $fn$`);
    await runner.query(`REVOKE ALL ON FUNCTION orngpages_owner_live_storage(uuid) FROM PUBLIC`);
    await runner.query(
      `GRANT EXECUTE ON FUNCTION orngpages_owner_live_storage(uuid) TO orngpages_app`,
    );

    await runner.query(`
      CREATE TABLE IF NOT EXISTS app_email_log (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "projectId" uuid NOT NULL,
        "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        env text NOT NULL,
        kind text NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS app_email_log_user_created ON app_email_log ("userId", "createdAt")`,
    );
    await runner.query(`ALTER TABLE app_email_log ENABLE ROW LEVEL SECURITY`);
    await runner.query(`DROP POLICY IF EXISTS app_email_log_app_scope ON app_email_log`);
    await runner.query(
      `CREATE POLICY app_email_log_app_scope ON app_email_log TO orngpages_app USING (${SCOPE}) WITH CHECK (${SCOPE})`,
    );
    await runner.query(`GRANT INSERT ON app_email_log TO orngpages_app`);
    await runner.query(`GRANT SELECT ("name") ON projects TO orngpages_app`);

    await runner.query(`
      CREATE TABLE IF NOT EXISTS app_email_months (
        "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        month date NOT NULL,
        sent integer NOT NULL DEFAULT 0,
        charged integer NOT NULL DEFAULT 0,
        absorbed integer NOT NULL DEFAULT 0,
        debt integer NOT NULL DEFAULT 0,
        "graceNoticeAt" timestamptz,
        "debtNoticeAt" timestamptz,
        "debtAlertAt" timestamptz,
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("userId", month)
      )`);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS allowance_notices (
        "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject text NOT NULL,
        kind text NOT NULL,
        level integer NOT NULL,
        "notifiedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("userId", subject, kind)
      )`);

    await runner.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS "creditsEmailDebt" bigint NOT NULL DEFAULT 0`,
    );
    await runner.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS "lastActiveAt" timestamptz`);
    await runner.query(`
      UPDATE users u SET "lastActiveAt" = GREATEST(
        u."createdAt",
        (SELECT MAX(t."createdAt") FROM refresh_tokens t WHERE t."userId" = u.id),
        (SELECT MAX(r."queuedAt") FROM agent_runs r WHERE r."userId" = u.id))
      WHERE u."lastActiveAt" IS NULL`);
    await runner.query(`ALTER TABLE users ALTER COLUMN "lastActiveAt" SET DEFAULT now()`);
    await runner.query(`ALTER TABLE users ALTER COLUMN "lastActiveAt" SET NOT NULL`);
    await runner.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS "planEndedAt" timestamptz`);
    // Plans that already ended start their 90 days now, so no one loses a project without the full notice.
    await runner.query(`
      UPDATE users u SET "planEndedAt" = now()
       WHERE u."planEndedAt" IS NULL
         AND EXISTS (SELECT 1 FROM projects p
                      WHERE p."userId" = u.id AND p."unpublishReason" = 'SUBSCRIPTION_ENDED'
                        AND p."deletedAt" IS NULL)`);
    await runner.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS "deletionDueAt" timestamptz`);
    await runner.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS "deletionNoticeDays" integer`);
    await runner.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS "deletionReason" text`);

    await runner.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS "appCeilingAt" timestamptz`);
    await runner.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS "appCeilingKind" text`);
    await runner.query(
      `ALTER TABLE projects ADD COLUMN IF NOT EXISTS "appCeilingAlertedAt" timestamptz`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS "appCeilingAlertedAt"`);
    await runner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS "appCeilingKind"`);
    await runner.query(`ALTER TABLE projects DROP COLUMN IF EXISTS "appCeilingAt"`);
    for (const column of [
      'deletionReason',
      'deletionNoticeDays',
      'deletionDueAt',
      'planEndedAt',
      'lastActiveAt',
      'creditsEmailDebt',
    ]) {
      // eslint-disable-next-line no-await-in-loop -- one column at a time
      await runner.query(`ALTER TABLE users DROP COLUMN IF EXISTS "${column}"`);
    }
    await runner.query(`DROP TABLE IF EXISTS allowance_notices`);
    await runner.query(`DROP TABLE IF EXISTS app_email_months`);
    await runner.query(`REVOKE SELECT ("name") ON projects FROM orngpages_app`);
    await runner.query(`DROP TABLE IF EXISTS app_email_log`);
    await runner.query(`DROP FUNCTION IF EXISTS orngpages_owner_live_storage(uuid)`);
  }
}
