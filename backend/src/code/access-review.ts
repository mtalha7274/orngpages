import type { CodeSaveConfirmation } from '@repo/shared';
import type { AppDbService } from '../apps/app-db.service';
import { accessChange, accessConfirmation } from './owner-save-checks';

/**
 * CODE-EXPORT-PLAN CE1.18: what the owner has to confirm before the app's schema or sign-in settings change like this, or
 * null. Asked for a hand save in the Code view and for a commit from GitHub (GC10.7). Records of collections that
 * disappear are counted on the app role.
 */
export async function reviewAccess(
  appDb: Pick<AppDbService, 'withDataScope'>,
  projectId: string,
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): Promise<CodeSaveConfirmation | null> {
  const change = accessChange(before, after);
  if (!change) return null;
  const names = change.removedCollections.map((collection) => collection.name);
  const counts =
    names.length === 0
      ? new Map<string, number>()
      : await appDb
          .withDataScope(projectId, 'live', async (scope) => {
            const rows = (await scope.manager.query(
              `SELECT collection, count(*)::int AS n FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL AND collection = ANY($3) GROUP BY collection`,
              [scope.projectId, scope.env, names],
            )) as { collection: string; n: number }[];
            return new Map(rows.map((row) => [row.collection, row.n]));
          })
          .catch(() => new Map<string, number>());
  return accessConfirmation(change, counts);
}
