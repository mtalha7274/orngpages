import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppDbService } from '../../src/apps/app-db.service';
import { clearIdlePreview, touchPreview } from '../../src/apps/runtime/preview-activity';
import { stateGet, statePut } from '../../src/apps/runtime/runtime-state';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES } from '../../src/database/entities';
import type { StorageService } from '../../src/storage/storage.service';
import { projectFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';

const DAY = 24 * 60 * 60_000;
const TESTER = '0190a000-0000-7000-8000-000000000001';

/** OFFER-PLAN OF4.6: what testers made in a preview unused for 30 days goes; the AI's and the owner's data stays. */
describe('clearing idle preview test data (OF4.6)', () => {
  let dataSource: DataSource;
  let db: AppDbService;
  let projectId: string;
  const deleteObject = vi.fn<StorageService['deleteObject']>(() => Promise.resolve());
  const storage = { deleteObject } as unknown as StorageService;
  const start = new Date('2026-11-01T00:00:00Z');
  const at = (days: number) => new Date(start.getTime() + days * DAY);
  const clear = (now: Date, lastRunAt: Date | null = null) =>
    db.withAppScope(projectId, 'preview', (s) => clearIdlePreview(s, storage, lastRunAt, now));

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    const user = await userFactory(dataSource)();
    projectId = (await projectFactory(dataSource)({ userId: user.id })).id;
    db = new AppDbService(
      dataSource,
      new AppConfigService({ DATABASE_URL: process.env.DATABASE_URL }),
    );

    await db.withAppScope(projectId, 'preview', async (s) => {
      await statePut(s, 'user', 'tester-key', {
        id: TESTER,
        email: 'tester@example.com',
        role: 'member',
      });
      await statePut(s, 'session', 'session-key', { userKey: 'tester-key', host: 'x' });
      await statePut(s, 'action', 'like-1', { owner: TESTER });
      await statePut(s, 'file', 'file-1', { owner: TESTER, key: 'previews/file-1.png', size: 10 });
      await statePut(s, 'verification', 'v1:home', { ok: true });
      await statePut(s, 'counter', 'events', { next: '7' });
      await s.records.save(
        [
          { data: { text: 'From the AI' }, sample: true, createdBy: null },
          { data: { text: "The owner's test" }, sample: false, createdBy: null },
          { data: { text: "A tester's message" }, sample: false, createdBy: TESTER },
        ].map((row, index) =>
          s.records.create({ ...s.where, collection: 'messages', position: index, ...row }),
        ),
      );
    });
  });

  afterAll(async () => {
    await dataSource?.destroy();
    await closeResetStateConnection();
  });

  it('starts the 30 days the first time it sees a project, and waits while the preview is used', async () => {
    expect(await clear(at(0))).toBeNull();
    expect(await clear(at(29))).toBeNull();
    // A chat run on day 5 counts as use.
    expect(await clear(at(31), at(5))).toBeNull();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("clears what testers made after 30 idle days, and keeps the AI's and the owner's data", async () => {
    expect(await clear(at(31))).toEqual({ files: 1, records: 1, accounts: 1 });
    expect(deleteObject).toHaveBeenCalledWith('sites', 'previews/file-1.png');
    const left = await db.withAppScope(projectId, 'preview', async (s) => ({
      records: (await s.records.find({ where: s.where, withDeleted: true })).map(
        (row) => row.data.text,
      ),
      kinds: (
        await s.manager.query<{ kind: string }[]>(
          `SELECT kind FROM app_runtime_state WHERE "projectId"=$1 AND env=$2 ORDER BY kind`,
          [s.projectId, s.env],
        )
      ).map((row) => row.kind),
    }));
    expect(left.records.map(String).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'From the AI',
      "The owner's test",
    ]);
    expect(left.kinds).toEqual(['activity', 'counter', 'verification']);
  });

  it('clears once, then waits for the preview to be used again', async () => {
    expect(await clear(at(60))).toBeNull();
    const now = at(61).getTime();
    await touchPreview(db, projectId, now);
    const activity = await db.withAppScope(projectId, 'preview', (s) =>
      stateGet<{ at: string; clearedAt?: string }>(s, 'activity', 'preview'),
    );
    expect(activity).toEqual({ at: at(61).toISOString(), clearedAt: at(31).toISOString() });
    expect(await clear(at(90))).toBeNull();
    expect(await clear(at(92))).toEqual({ files: 0, records: 0, accounts: 0 });
  });
});
