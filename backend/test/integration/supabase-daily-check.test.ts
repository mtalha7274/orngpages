import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  NotificationEntity,
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
} from '../../src/database/entities';
import { SupabaseBackendService } from '../../src/integrations/supabase/supabase-backend.service';
import { SupabaseConnectionsService } from '../../src/integrations/supabase/supabase-connections.service';
import { SupabaseDailyCheckService } from '../../src/integrations/supabase/supabase-daily-check.service';
import { SupabasePublishCheckService } from '../../src/integrations/supabase/supabase-publish-check.service';
import { SupabaseSignInService } from '../../src/integrations/supabase/supabase-sign-in.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { NOTES_TABLE, SupabaseWorld } from './supabase-world';

/** EXTERNAL-BACKEND-PLAN EB6.2: every day after publishing, by the worker. */
describe('the daily check of owners’ backends (EB6.2)', () => {
  let world: SupabaseWorld;
  let daily: SupabaseDailyCheckService;

  beforeAll(async () => {
    world = await SupabaseWorld.start();
    daily = new SupabaseDailyCheckService(
      world.get(SupabaseBackendService),
      world.get(SupabasePublishCheckService),
      world.get(SupabaseSignInService),
      world.get(SupabaseConnectionsService),
      world.get(NotificationsService),
      world.db.getRepository(ProjectBackendEntity),
      world.db.getRepository(ProjectEntity),
    );
  });
  beforeEach(async () => {
    await world.connected();
    await world.database.client.query(NOTES_TABLE);
    await world.db.getRepository(ProjectEntity).update(world.project.id, { status: 'PUBLISHED' });
  });
  afterEach(() => world.clear());
  afterAll(() => world.stop());

  const backends = () => world.db.getRepository(ProjectBackendEntity);
  const backend = () => backends().findOneByOrFail({ projectId: world.project.id });
  /** A later day, so many days on. */
  const nextDay = async (days = 1) => {
    await world.db.query(
      `UPDATE project_backends SET "nextCheckAt" = now(), "rulesCheckedAt" = "rulesCheckedAt" - make_interval(days => $1)`,
      [days],
    );
    await daily.run();
  };
  const alerts = async () =>
    (
      await world.db
        .getRepository(NotificationEntity)
        .find({ where: { type: 'BACKEND_ALERT' }, order: { createdAt: 'ASC' } })
    ).map((row) => row.payload);
  const openUp = () =>
    world.database.client.query(
      'alter table public.notes disable row level security; grant select on public.notes to anon',
    );
  const closeIt = () =>
    world.database.client.query(
      'alter table public.notes enable row level security; revoke select on public.notes from anon',
    );

  it('tells the owner once that a live app’s data is open, and again only when it comes back', async () => {
    await daily.run();
    expect(await alerts()).toEqual([]);
    expect((await backend()).nextCheckAt.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);

    await openUp();
    // Not its day yet.
    await daily.run();
    await nextDay(8);
    const open = { problem: 'open', lines: [expect.stringContaining('notes has no access rules')] };
    expect(await alerts()).toEqual([open]);
    await nextDay(8);
    expect(await alerts()).toEqual([open]);

    await closeIt();
    await nextDay(8);
    await openUp();
    await nextDay(8);
    expect(await alerts()).toEqual([open, open]);

    const { body } = await world.api().get('/notifications').expect(200);
    expect(body.items[0]).toMatchObject({
      title: 'Your app’s data is open to anyone',
      link: `/projects/${world.project.id}/integrations/supabase`,
    });
  });

  it('reads a free project’s rules further apart than its pause, so it never keeps it awake', async () => {
    await daily.run();
    const first = (await backend()).rulesCheckedAt;
    expect(first).not.toBeNull();
    await openUp();
    await nextDay(7);
    expect(await alerts()).toEqual([]);

    // The paid plan never pauses: every day.
    await backends().update({ projectId: world.project.id }, { rulesCheckedAt: first });
    world.fake.organizations[0]!.plan = 'pro';
    await nextDay(1);
    expect(await alerts()).toHaveLength(1);
  });

  it('tells the owner once that a live app is paused, not when Supabase just doesn’t answer', async () => {
    world.fake.down = true;
    await nextDay();
    expect((await backend()).status).toBe('unreachable');
    world.fake.down = false;
    world.remote.status = 'INACTIVE';
    await nextDay();
    await nextDay();
    expect(await alerts()).toEqual([{ problem: 'paused', name: 'Notes' }]);
    // Awake, then paused again: news.
    world.remote.status = 'ACTIVE_HEALTHY';
    await nextDay();
    world.remote.status = 'INACTIVE';
    await nextDay();
    expect(await alerts()).toHaveLength(2);
  });

  it('leaves an app that isn’t live alone', async () => {
    await world.db.getRepository(ProjectEntity).update(world.project.id, { status: 'DRAFT' });
    world.remote.status = 'INACTIVE';
    await daily.run();
    expect((await backend()).status).toBe('paused');
    expect(await alerts()).toEqual([]);
  });

  it('puts right an address Supabase missed, at the next run', async () => {
    const signIn = world.get(SupabaseSignInService);
    await backends().update(
      { projectId: world.project.id },
      { addresses: ['https://old.example.test'] },
    );
    world.fake.down = true;
    await signIn.followAddressesSafely(world.project.id);
    world.fake.down = false;
    expect((await backend()).addresses).toEqual(['https://old.example.test']);
    await daily.run();
    const { addresses } = await backend();
    expect(addresses).not.toContain('https://old.example.test');
    expect(addresses).toHaveLength(4);
  });

  it('gives back an approval no project uses after a week', async () => {
    const connections = world.db.getRepository(SupabaseConnectionEntity);
    await world.db.query(
      `UPDATE supabase_connections SET "updatedAt" = now() - interval '30 days'`,
    );
    await daily.run();
    expect(await connections.count()).toBe(1);
    await backends().update({ projectId: world.project.id }, { connectionId: null });
    await world.db.query(`UPDATE supabase_connections SET "updatedAt" = now() - interval '6 days'`);
    await daily.run();
    expect(await connections.count()).toBe(1);
    await world.db.query(`UPDATE supabase_connections SET "updatedAt" = now() - interval '8 days'`);
    await daily.run();
    expect(await connections.count()).toBe(0);
  });
});
