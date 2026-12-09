import type { EntityManager } from 'typeorm';
import { SiteSecretEntity } from '../../database/entities';
import { cleanSecretNames } from './export-tree';

/** CODE-EXPORT-PLAN CE6.2: the project's own secrets, by name only (the query never selects a value). Connection
 * secrets (Stripe's) and anything that isn't a plain env name are left out. Sorted, so the export stays the same. */
export async function exportSecretNames(
  manager: EntityManager,
  projectId: string,
): Promise<string[]> {
  const rows = await manager
    .getRepository(SiteSecretEntity)
    .find({ where: { projectId }, select: { id: true, name: true } });
  return cleanSecretNames(rows.map((row) => row.name));
}
