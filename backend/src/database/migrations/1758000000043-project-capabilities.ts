import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CAPABILITIES-PLAN CB1: what each project has turned on beyond pages. Existing projects get what their files and
 * secrets already use, so nothing they have disappears from the project panel. Additive; safe to apply first.
 */
export class ProjectCapabilities1758000000043 implements MigrationInterface {
  name = 'ProjectCapabilities1758000000043';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE projects ADD COLUMN IF NOT EXISTS capabilities text[] NOT NULL DEFAULT '{}'`,
    );
    await runner.query(`
      UPDATE projects p SET capabilities = ARRAY(
        SELECT c FROM unnest(ARRAY['database','users','files','secrets','store']) c WHERE
          (c = 'database' AND EXISTS (SELECT 1 FROM project_files f WHERE f."projectId" = p.id
            AND f.path = 'app/schema.json' AND f.content ~ '"collections"\\s*:\\s*\\{\\s*"'))
          OR (c = 'users' AND EXISTS (SELECT 1 FROM project_files f WHERE f."projectId" = p.id
            AND f.path = 'app/auth.json'))
          OR (c = 'files' AND EXISTS (SELECT 1 FROM project_files f WHERE f."projectId" = p.id
            AND f.path ~ '\\.[jt]sx?$' AND f.content ~ '\\museUpload\\M'))
          OR (c = 'secrets' AND EXISTS (SELECT 1 FROM site_secrets s WHERE s."projectId" = p.id))
          OR (c = 'store' AND EXISTS (SELECT 1 FROM project_files f WHERE f."projectId" = p.id
            AND f.path = 'app/schema.json' AND f.content ~ '"products"\\s*:'))
      )`);
    // Users and files keep their data in the database, and a store's products are in it.
    await runner.query(`UPDATE projects SET capabilities = capabilities || ARRAY['database']
      WHERE capabilities && ARRAY['users','files','store'] AND NOT ('database' = ANY(capabilities))`);
    await runner.query(`UPDATE projects SET capabilities = capabilities || ARRAY['users']
      WHERE 'files' = ANY(capabilities) AND NOT ('users' = ANY(capabilities))`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('ALTER TABLE projects DROP COLUMN capabilities');
  }
}
