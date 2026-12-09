import { MigrationInterface, QueryRunner } from 'typeorm';

/** Every table the app role may touch. Later phases add theirs here (orders in DY3.1), each with the same policy. */
const APP_TABLES = ['app_records', 'app_record_changes'];

/**
 * DYNAMIC-SITES-PLAN DY1.4 (§3.4): the `orngpages_app` role and row-level security on the app tables. The role can't
 * bypass RLS, has short timeouts and is granted only the app tables, never OrngPages' own. With no project or env set
 * in the transaction it sees no rows. It's created without a login; `pnpm ops:app-db-role` gives it one from
 * `APP_DATABASE_URL`. The owning role (migrations, `api`) owns the tables, so RLS doesn't bind it (no FORCE).
 */
export class AppDbRole1758000000032 implements MigrationInterface {
  name = 'AppDbRole1758000000032';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orngpages_app') THEN
        CREATE ROLE orngpages_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
      END IF;
    END $$`);
    await queryRunner.query(`ALTER ROLE orngpages_app SET statement_timeout = '3s'`);
    await queryRunner.query(
      `ALTER ROLE orngpages_app SET idle_in_transaction_session_timeout = '5s'`,
    );
    await queryRunner.query(`DO $$ BEGIN
      EXECUTE format('GRANT CONNECT ON DATABASE %I TO orngpages_app', current_database());
    END $$`);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO orngpages_app`);
    // The owning role switches to the app role (`SET LOCAL ROLE`) where no separate app login is configured.
    await queryRunner.query(`DO $$ BEGIN
      EXECUTE format('GRANT orngpages_app TO %I', current_user);
    END $$`);
    const scope = `"projectId" = NULLIF(current_setting('orngpages.project_id', true), '')::uuid
          AND "env" = current_setting('orngpages.env', true)`;
    await queryRunner.query(
      APP_TABLES.flatMap((table) => [
        `GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO orngpages_app`,
        `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`,
        `CREATE POLICY "${table}_app_scope" ON "${table}" TO orngpages_app USING (${scope}) WITH CHECK (${scope})`,
      ]).join(';\n'),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      APP_TABLES.flatMap((table) => [
        `DROP POLICY IF EXISTS "${table}_app_scope" ON "${table}"`,
        `ALTER TABLE "${table}" DISABLE ROW LEVEL SECURITY`,
        `REVOKE ALL ON "${table}" FROM orngpages_app`,
      ]).join(';\n'),
    );
    await queryRunner.query(`REVOKE USAGE ON SCHEMA public FROM orngpages_app`);
    // The role stays: other databases on the server (tests, a restored copy) may still use it.
  }
}
