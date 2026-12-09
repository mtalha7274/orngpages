import { createHash } from 'node:crypto';
import type { AppUser } from '@repo/shared/app';
import type { AppEnv } from '../../database/entities';
import type { StorageService } from '../../storage/storage.service';
import type { AppDbService } from '../app-db.service';

/**
 * Everything a visitor account owns, removed: their uploaded files (storage first), their actions and events, the
 * account with its sessions and sign-in links, and the rows they created. A visitor deleting their own account and
 * the owner removing it from Cloud → Users do exactly the same.
 */
export async function removeVisitor(
  db: AppDbService,
  storage: StorageService,
  projectId: string,
  env: AppEnv,
  user: AppUser,
): Promise<void> {
  const files = await db.withAppScope(projectId, env, (s) =>
    s.manager.query<{ key: string }[]>(
      `SELECT value->>'key' AS key FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='file' AND value->>'owner'=$3`,
      [projectId, env, user.id],
    ),
  );
  // eslint-disable-next-line no-await-in-loop -- one object at a time, before the rows that point at them go
  for (const file of files) await storage.deleteObject('sites', file.key);
  await db.withAppScope(projectId, env, async (s) => {
    await s.manager.query(
      `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND ((kind IN ('file','action') AND value->>'owner'=$3) OR (kind='event' AND value->'row'->>'createdBy'=$3))`,
      [projectId, env, user.id],
    );
    await s.manager.query(
      `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND ((kind='user' AND value->>'id'=$3) OR (kind IN ('session','login') AND value->>'userKey'=$4))`,
      [s.projectId, s.env, user.id, createHash('sha256').update(user.email).digest('hex')],
    );
    await s.records.softDelete({ ...s.where, createdBy: user.id });
  });
}
