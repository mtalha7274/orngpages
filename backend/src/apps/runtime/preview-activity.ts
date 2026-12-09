/* oxlint-disable no-await-in-loop -- Files are removed one at a time, before the rows that point at them. */
import type { StorageService } from '../../storage/storage.service';
import type { AppDbService, AppScope } from '../app-db.service';
import { stateGet, statePut } from './runtime-state';

/** OFFER-PLAN OF4.6: a preview nobody has used for this long loses what its testers made. */
export const PREVIEW_IDLE_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
const TOUCH_EVERY_MS = 60 * 60_000;

/** One row per project (`app_runtime_state`, kind `activity`, env `preview`): when its preview was last used. */
interface PreviewActivity {
  at: string;
  clearedAt?: string;
}

const lastTouch = new Map<string, number>();

/** Marks the project's preview as used. At most once an hour per project and process, so requests stay cheap. */
export async function touchPreview(
  db: AppDbService,
  projectId: string,
  now = Date.now(),
): Promise<void> {
  if (now - (lastTouch.get(projectId) ?? 0) < TOUCH_EVERY_MS) {
    return;
  }
  if (lastTouch.size > 10_000) {
    lastTouch.clear();
  }
  lastTouch.set(projectId, now);
  await db.withAppScope(projectId, 'preview', async (s) => {
    const current = await stateGet<PreviewActivity>(s, 'activity', 'preview');
    await statePut(s, 'activity', 'preview', { ...current, at: new Date(now).toISOString() });
  });
}

/**
 * OFFER-PLAN OF4.6, in the preview's scope: when nobody has used the preview (a preview request, an owner's or the
 * AI's change to its data, or any chat run on the project) for 30 days, removes what testers made there: their
 * uploads (storage first), the records their accounts created, and the accounts with their sessions, sign-in links
 * and actions. The AI's sample records and the owner's own test records stay, so the app still shows them; the
 * version checks (`verification`) and event counters stay too. A project seen for the first time starts its 30 days
 * now, and a cleared preview isn't cleared again until it has been used. Returns what it removed, or null.
 */
export async function clearIdlePreview(
  s: AppScope,
  storage: StorageService,
  lastRunAt: Date | null,
  now = new Date(),
): Promise<{ files: number; records: number; accounts: number } | null> {
  const activity = await stateGet<PreviewActivity>(s, 'activity', 'preview');
  if (!activity) {
    await statePut(s, 'activity', 'preview', { at: now.toISOString() });
    return null;
  }
  const [change] = await s.manager.query<{ at: Date | null }[]>(
    `SELECT max("createdAt") AS at FROM app_record_changes WHERE "projectId"=$1 AND env=$2`,
    [s.projectId, s.env],
  );
  const lastUsed = Math.max(
    Date.parse(activity.at),
    change?.at ? new Date(change.at).getTime() : 0,
    lastRunAt?.getTime() ?? 0,
  );
  if (now.getTime() - lastUsed < PREVIEW_IDLE_DAYS * DAY_MS) {
    return null;
  }
  if (activity.clearedAt && Date.parse(activity.clearedAt) >= lastUsed) {
    return null;
  }

  const files = await s.manager.query<{ key: string }[]>(
    `SELECT value->>'key' AS key FROM app_runtime_state
      WHERE "projectId"=$1 AND env=$2 AND kind='file' AND value->>'owner' IS NOT NULL`,
    [s.projectId, s.env],
  );
  for (const file of files) {
    await storage.deleteObject('sites', file.key);
  }
  await s.manager.query(
    `DELETE FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 AND kind='file' AND value->>'owner' IS NOT NULL`,
    [s.projectId, s.env],
  );
  const records = await s.manager.query<{ id: string }[]>(
    `WITH gone AS (
       DELETE FROM app_records WHERE "projectId"=$1 AND env=$2 AND "createdBy" IS NOT NULL RETURNING id
     ) SELECT id FROM gone`,
    [s.projectId, s.env],
  );
  if (records.length > 0) {
    await s.manager.query(
      `DELETE FROM app_record_changes WHERE "projectId"=$1 AND env=$2 AND "recordId" = ANY($3::uuid[])`,
      [s.projectId, s.env, records.map((record) => record.id)],
    );
  }
  const accounts = await s.manager.query<{ kind: string }[]>(
    `WITH gone AS (
       DELETE FROM app_runtime_state
        WHERE "projectId"=$1 AND env=$2 AND kind IN ('user','session','login','action') RETURNING kind
     ) SELECT kind FROM gone`,
    [s.projectId, s.env],
  );
  await statePut(s, 'activity', 'preview', { at: activity.at, clearedAt: now.toISOString() });
  return {
    files: files.length,
    records: records.length,
    accounts: accounts.filter((row) => row.kind === 'user').length,
  };
}
