import type { EntityManager } from 'typeorm';

/**
 * SELF-HOSTED-TO-HOSTED OS6.22: projects an import is still filling. Their row exists from the start (so their
 * files are never taken for orphans), but "Your sites" leaves them out until they're whole.
 */
export async function importingProjectIds(
  manager: EntityManager,
  userId: string,
): Promise<Set<string>> {
  const rows = await manager.query<{ projectId: string }[]>(
    `SELECT "projectId" FROM project_packages
      WHERE "userId" = $1 AND direction = 'import' AND status IN ('queued', 'working') AND "projectId" IS NOT NULL`,
    [userId],
  );
  return new Set(rows.map((row) => row.projectId));
}
