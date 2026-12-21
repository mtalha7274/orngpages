import { ConflictException, GoneException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectEntity } from '../database/entities';
import { ProjectLifecycleService } from './project-lifecycle.service';

const DAY_MS = 24 * 60 * 60 * 1000;

function setup(
  overrides: {
    deleted?: Partial<ProjectEntity> | null;
    count?: number;
    owned?: Partial<ProjectEntity>[];
    remaining?: { id: string }[];
  } = {},
) {
  const projects = {
    update: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    softDelete: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    // SHARED-DATA-PLAN: a delete ends the project's data links in a transaction (none here). OC2.10: the OrngBot
    // keys read before a purge or an account deletion (none here).
    manager: {
      transaction: <T>(work: (manager: { query: () => Promise<unknown[]> }) => Promise<T>) =>
        work({ query: () => Promise.resolve([]) }),
      query: () => Promise.resolve([]),
    },
    restore: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    delete: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    count: vi.fn<() => Promise<number>>(() => Promise.resolve(overrides.count ?? 0)),
    findOne: vi.fn<() => Promise<unknown>>(() => Promise.resolve(overrides.deleted ?? null)),
    findOneOrFail: vi.fn<() => Promise<unknown>>(() => Promise.resolve({ id: 'p1' })),
    find: vi.fn<(options: { where: Record<string, unknown> }) => Promise<unknown[]>>((options) =>
      Promise.resolve(
        'userId' in options.where
          ? (overrides.owned ?? [])
          : 'deletedAt' in options.where
            ? [{ id: OLD }]
            : (overrides.remaining ?? []),
      ),
    ),
  };
  const deployments = {
    findOne: vi.fn<() => Promise<unknown>>(() =>
      Promise.resolve({
        snapshot: {
          code: { 'site.json': JSON.stringify({ pages: [{ path: '/' }, { path: '/menu' }] }) },
        },
      }),
    ),
  };
  const queue = {
    add: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    addBulk: vi.fn<
      (jobs: { name: string; data: unknown; opts: { delay: number } }[]) => Promise<void>
    >(() => Promise.resolve()),
  };
  const domains = {
    find: vi.fn<() => Promise<unknown[]>>(() =>
      Promise.resolve([{ hostname: 'www.paws.com', apexHostname: 'paws.com' }]),
    ),
    delete: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
  };
  const runs = {
    update: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
    find: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([{ id: 'run-1' }])),
  };
  const redis = {
    publish: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(1)),
  };
  const aborts = { requestAbort: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()) };
  const storage = {
    deletePrefix: vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve()),
  };
  const config = {
    get: (group: string) =>
      group === 'core' ? { ROOT_DOMAIN: 'orngpages.site', MAX_PROJECTS_PER_USER: 3 } : {},
  };
  const supabase = { letGo: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()) };
  const service = new ProjectLifecycleService(
    projects as never,
    domains as never,
    runs as never,
    deployments as never,
    queue as never,
    redis as never,
    aborts as never,
    storage as never,
    {} as never,
    {} as never,
    config as never,
    supabase as never,
  );
  return { service, supabase, projects, domains, runs, redis, aborts, storage, queue };
}

const OLD = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a50';
const P1 = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a51';
const P2 = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a52';
const liveFields = {
  id: 'p1',
  slug: 'paws',
  status: 'PUBLISHED',
  activeDeploymentId: 'd1',
} as const;
const live = liveFields as unknown as ProjectEntity;

describe('ProjectLifecycleService (MULTI-PROJECT M1)', () => {
  it('takes a deleted site offline, releases its domain and stops the AI', async () => {
    const { service, projects, domains, runs, redis, aborts } = setup();
    await service.softDelete(live);
    expect(projects.update).toHaveBeenCalledWith('p1', {
      customDomain: null,
      status: 'UNPUBLISHED',
      unpublishReason: 'OWNER',
    });
    expect(domains.delete).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(runs.update).toHaveBeenCalled();
    expect(aborts.requestAbort).toHaveBeenCalledWith('run-1');
    expect(projects.softDelete).toHaveBeenCalledWith('p1');
    const hosts = (JSON.parse(redis.publish.mock.calls[0]![1] as string) as { hosts: string[] })
      .hosts;
    expect(hosts).toEqual(['paws.orngpages.site', 'www.paws.com', 'paws.com']);
  });

  it('restores within the window', async () => {
    const { service, projects } = setup({ deleted: { id: 'p1', deletedAt: new Date() } });
    await service.restore('u1', 'p1');
    expect(projects.restore).toHaveBeenCalledWith('p1');
  });

  it('refuses after the window, at the site limit, or for someone else', async () => {
    const expired = setup({ deleted: { id: 'p1', deletedAt: new Date(Date.now() - 8 * DAY_MS) } });
    await expect(expired.service.restore('u1', 'p1')).rejects.toBeInstanceOf(GoneException);
    const full = setup({ deleted: { id: 'p1', deletedAt: new Date() }, count: 3 });
    await expect(full.service.restore('u1', 'p1')).rejects.toBeInstanceOf(ConflictException);
    const missing = setup({ deleted: null });
    await expect(missing.service.restore('u1', 'p1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('purges expired sites: queues the file purge, then deletes the row', async () => {
    const { service, projects, storage, queue } = setup();
    expect(await service.purgeExpired()).toBe(1);
    expect(queue.addBulk).toHaveBeenCalledTimes(1);
    expect(queue.addBulk.mock.invocationCallOrder[0]!).toBeLessThan(
      projects.delete.mock.invocationCallOrder[0]!,
    );
    expect(projects.delete).toHaveBeenCalledWith(OLD);
    // Files go in the job, not inline, so an R2 error can't stop the nightly sweep.
    expect(storage.deletePrefix).not.toHaveBeenCalled();
  });
});

describe('ProjectLifecycleService (DATA-DELETION X1)', () => {
  it('purges a live site from the CDN on delete: its own address and every page', async () => {
    const { service, queue } = setup();
    await service.softDelete(live);
    expect(queue.add).toHaveBeenCalledWith(
      'cdn-purge',
      { hosts: ['paws.orngpages.site'], paths: ['/', '/menu'] },
      expect.objectContaining({ attempts: 6 }),
    );
  });

  it('skips the CDN purge for a site that was not live', async () => {
    const { service, queue } = setup();
    await service.softDelete({ ...liveFields, status: 'UNPUBLISHED' } as unknown as ProjectEntity);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('retires an account: live sites go offline, every site is queued for the file purge', async () => {
    const { service, projects, queue } = setup({
      owned: [
        { ...liveFields, id: P1 },
        { id: P2, slug: 'old', status: 'UNPUBLISHED', deletedAt: new Date() },
      ],
    });
    expect(await service.retireAccountSites('u1')).toEqual([P1, P2]);
    expect(projects.softDelete).toHaveBeenCalledTimes(1);
    expect(projects.softDelete).toHaveBeenCalledWith(P1);
    const jobs = queue.addBulk.mock.calls[0]![0];
    expect(jobs.map((job) => job.data)).toEqual([
      { projectIds: [P1, P2] },
      { projectIds: [P1, P2] },
    ]);
    // A first pass, and a later one for files work in flight wrote after it.
    expect(jobs[0]!.opts.delay).toBeLessThan(jobs[1]!.opts.delay);
  });

  it('refuses anything but site ids, so a prefix can never widen', async () => {
    const { service } = setup();
    await expect(service.queueStoragePurge([''])).rejects.toThrow('bad_id');
    await expect(service.queueStoragePurge(['../x'])).rejects.toThrow('bad_id');
  });

  it('deletes the files of sites whose rows are gone', async () => {
    const { service, storage } = setup({ remaining: [] });
    await service.runStoragePurge([P1, P2]);
    expect(storage.deletePrefix.mock.calls).toEqual([
      ['assets', `assets/${P1}/`],
      ['sites', `sites/${P1}/`],
      ['assets', `assets/${P2}/`],
      ['sites', `sites/${P2}/`],
    ]);
  });

  it('keeps the files of a site whose row still exists, and retries', async () => {
    const { service, storage } = setup({ remaining: [{ id: P2 }] });
    await expect(service.runStoragePurge([P1, P2])).rejects.toThrow('rows_remain');
    expect(storage.deletePrefix).toHaveBeenCalledWith('assets', `assets/${P1}/`);
    expect(storage.deletePrefix).not.toHaveBeenCalledWith('assets', `assets/${P2}/`);
    expect(storage.deletePrefix).not.toHaveBeenCalledWith('sites', `sites/${P2}/`);
  });
});
