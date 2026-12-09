import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 2026-12-08: a site a connected AI built (ChatGPT, Claude…) counts as a finished first build. Until now only a
 * `src/sections/` write marked it, so sites built as pages stayed on the builder's "Your site appears here" canvas,
 * though their preview link worked. Marks those already built; new ones are marked when the AI saves (write.tools).
 */
export class OwnAiFirstBuild1758000000086 implements MigrationInterface {
  name = 'OwnAiFirstBuild1758000000086';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE "projects" p SET "firstBuildCompletedAt" = built.at
         FROM (SELECT cv."projectId", min(cv."createdAt") AS at
                 FROM "code_versions" cv, jsonb_array_elements(cv."files") AS change
                WHERE cv."source" = 'EXTERNAL'
                  AND change->>'path' LIKE 'src/%'
                  AND change->'after' IS NOT NULL AND change->'after' <> 'null'::jsonb
                GROUP BY cv."projectId") built
        WHERE p.id = built."projectId" AND p."firstBuildCompletedAt" IS NULL`,
    );
  }

  async down(): Promise<void> {
    // Nothing to undo: those sites were built.
  }
}
