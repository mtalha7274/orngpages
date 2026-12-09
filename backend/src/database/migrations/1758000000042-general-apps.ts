import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Generic runtime state, under exactly the same project/environment RLS as app_records. */
export class GeneralApps1758000000042 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS app_runtime_state (
      "projectId" uuid NOT NULL,
      env text NOT NULL,
      kind text NOT NULL, key text NOT NULL, value jsonb NOT NULL DEFAULT '{}',
      "expiresAt" timestamptz,
      CONSTRAINT "PK_app_runtime_state" PRIMARY KEY ("projectId",env,kind,key),
      CONSTRAINT "FK_app_runtime_state_project" FOREIGN KEY ("projectId") REFERENCES projects(id) ON DELETE CASCADE,
      CONSTRAINT app_runtime_state_env CHECK ("env" IN ('live','preview'))
    )`);
    await q.query(
      `CREATE INDEX IF NOT EXISTS app_runtime_expiry ON app_runtime_state ("expiresAt") WHERE "expiresAt" IS NOT NULL`,
    );
    await q.query(`ALTER TABLE app_runtime_state ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE app_runtime_state FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS app_runtime_scope ON app_runtime_state`);
    await q.query(`CREATE POLICY app_runtime_scope ON app_runtime_state USING (
      "projectId" = NULLIF(current_setting('orngpages.project_id',true),'')::uuid
      AND env = current_setting('orngpages.env',true)) WITH CHECK (
      "projectId" = NULLIF(current_setting('orngpages.project_id',true),'')::uuid
      AND env = current_setting('orngpages.env',true))`);
    await q.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON app_runtime_state TO orngpages_app`);
    await q.query(`ALTER TABLE app_records ADD COLUMN IF NOT EXISTS "createdBy" uuid`);
    await q.query(`ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS "requirementResults" jsonb`);
  }
  async down(q: QueryRunner): Promise<void> {
    // Rollback removes application code, never visitor data. Retain the table and ownership metadata.
    await q.query(`REVOKE ALL ON app_runtime_state FROM orngpages_app`);
  }
}
