import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * CAPABILITIES-PLAN CB18: Leads became a capability. Projects with a lead form in their code, or leads already, get it
 * on, so no inbox disappears from the project panel. Additive and idempotent.
 */
export class LeadsCapability1758000000044 implements MigrationInterface {
  name = 'LeadsCapability1758000000044';
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      UPDATE projects p SET capabilities = ARRAY['leads'] || p.capabilities
      WHERE NOT ('leads' = ANY(p.capabilities)) AND (
        EXISTS (SELECT 1 FROM contacts c WHERE c."projectId" = p.id)
        OR EXISTS (SELECT 1 FROM project_files f WHERE f."projectId" = p.id
          AND f.path ~ '\\.[jt]sx?$' AND f.content ~ '<LeadForm\\M')
      )`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`UPDATE projects SET capabilities = array_remove(capabilities, 'leads')`);
  }
}
