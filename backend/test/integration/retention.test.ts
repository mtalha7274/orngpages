import { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntitlementService } from '../../src/plans/entitlement.service';
import type { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES, ProjectEntity, UserEntity } from '../../src/database/entities';
import type { ProjectLifecycleService } from '../../src/publishing/project-lifecycle.service';
import { RetentionService } from '../../src/retention/retention.service';
import { InMemoryMailTransport } from '../fakes/in-memory-mail-transport';
import { projectFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';

const DAY = 24 * 60 * 60_000;

/** OFFER-PLAN OF7: projects go 90 days after a plan ends, or after 12 inactive months on Free, never without both
 * reminders, and never while a plan is active. */
describe('RetentionService (OFFER-PLAN OF7)', () => {
  let db: DataSource;
  let retention: RetentionService;
  const mail = new InMemoryMailTransport();
  const softDelete = vi.fn<(project: ProjectEntity) => Promise<void>>(async (project) => {
    await db.getRepository(ProjectEntity).update(project.id, { deletedAt: new Date() });
  });
  let plan: string | null = null;

  beforeAll(async () => {
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    const config = {
      get: (group: string) =>
        group === 'billing' ? { BILLING_ENABLED: true } : { APP_URL: 'http://app.test' },
    } as unknown as AppConfigService;
    retention = new RetentionService(
      db,
      db.getRepository(ProjectEntity),
      { softDelete } as unknown as ProjectLifecycleService,
      { currentPlan: () => Promise.resolve(plan) } as unknown as EntitlementService,
      mail,
      config,
    );
  });

  beforeEach(async () => {
    await resetState(db);
    mail.clear();
    softDelete.mockClear();
    plan = null;
  });

  afterAll(async () => {
    await db.destroy();
    await closeResetStateConnection();
  });

  const reload = (id: string) => db.getRepository(UserEntity).findOneByOrFail({ id });

  it('after a plan ends: reminds 14 and 3 days before, then deletes; the account stays', async () => {
    const now = new Date();
    const user = await userFactory(db)({ planEndedAt: new Date(now.getTime() - 76 * DAY) });
    await projectFactory(db)({ userId: user.id, name: 'Bakery' });

    // Day 76: the first reminder fixes the date at day 90.
    await retention.run(now);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.subject).toBe('Your project will be deleted in 14 days');
    let after = await reload(user.id);
    expect(after.deletionReason).toBe('plan_ended');
    expect(after.deletionNoticeDays).toBe(14);
    const due = after.deletionDueAt!;
    expect(Math.round((due.getTime() - now.getTime()) / DAY)).toBe(14);

    // Nothing more until 3 days before.
    await retention.run(new Date(due.getTime() - 5 * DAY));
    expect(mail.sent).toHaveLength(1);
    await retention.run(new Date(due.getTime() - 3 * DAY));
    expect(mail.sent).toHaveLength(2);
    expect(softDelete).not.toHaveBeenCalled();

    await retention.run(new Date(due.getTime() + 1_000));
    expect(softDelete).toHaveBeenCalledTimes(1);
    after = await reload(user.id);
    expect([after.planEndedAt, after.deletionDueAt, after.deletionReason]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('never deletes with less notice than promised, even when the date already passed', async () => {
    const now = new Date();
    const user = await userFactory(db)({ planEndedAt: new Date(now.getTime() - 200 * DAY) });
    await projectFactory(db)({ userId: user.id });
    await retention.run(now);
    expect(softDelete).not.toHaveBeenCalled();
    const due = (await reload(user.id)).deletionDueAt!;
    expect(Math.round((due.getTime() - now.getTime()) / DAY)).toBe(14);
    // The last reminder's day was missed: it goes out now and the date moves 3 days on.
    await retention.run(new Date(due.getTime() + DAY));
    expect(mail.sent).toHaveLength(2);
    expect(softDelete).not.toHaveBeenCalled();
  });

  it('a Free account inactive for 12 months gets reminders at 30 and 7 days; a plan stops it all', async () => {
    const now = new Date();
    const lastActiveAt = new Date(now);
    lastActiveAt.setUTCMonth(lastActiveAt.getUTCMonth() - 12);
    const user = await userFactory(db)({
      lastActiveAt: new Date(lastActiveAt.getTime() + 20 * DAY),
    });
    await projectFactory(db)({ userId: user.id });
    await retention.run(now);
    expect(mail.sent).toHaveLength(1);
    expect((await reload(user.id)).deletionReason).toBe('inactive');

    plan = 'starter';
    await retention.run(new Date(now.getTime() + 40 * DAY));
    expect(softDelete).not.toHaveBeenCalled();
    expect((await reload(user.id)).deletionDueAt).toBeNull();
  });

  it('leaves recently active Free accounts alone', async () => {
    const user = await userFactory(db)({ lastActiveAt: new Date() });
    await projectFactory(db)({ userId: user.id });
    await retention.run(new Date());
    expect(mail.sent).toHaveLength(0);
  });
});
