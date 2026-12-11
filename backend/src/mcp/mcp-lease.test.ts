import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@repo/shared';
import type Redis from 'ioredis';
import type { EventBus } from '../events/event-bus.service';
import { McpLeaseService } from './mcp-lease.service';
import { McpToolError } from './server/mcp-error';

/** A tiny in-memory stand-in for the Redis calls the lease makes. */
function fakeRedis(): Redis {
  const store = new Map<string, string>();
  const api = {
    exists: (key: string) => Promise.resolve(store.has(key) ? 1 : 0),
    get: (key: string) => Promise.resolve(store.get(key) ?? null),
    set: (key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(key)) return Promise.resolve(null);
      store.set(key, value);
      return Promise.resolve('OK');
    },
    del: (key: string) => Promise.resolve(store.delete(key) ? 1 : 0),
    multi: () => {
      const ops: (() => Promise<unknown>)[] = [];
      const chain = {
        del: (key: string) => (ops.push(() => api.del(key)), chain),
        set: (key: string, value: string, ...args: unknown[]) => (
          ops.push(() => api.set(key, value, ...args)),
          chain
        ),
        exec: async () => Promise.all(ops.map((op) => op())),
      };
      return chain;
    },
  };
  return api as unknown as Redis;
}

/** The events the lease sent, as `[ownerId, projectId]`. */
function fakeBus(): { bus: EventBus; sent: [string, string][] } {
  const sent: [string, string][] = [];
  const bus = {
    publishProject: (project: { userId: string }, event: ServerEvent) => {
      if (event.type === 'mcp.lease.updated') sent.push([project.userId, event.projectId]);
      return Promise.resolve();
    },
  } as unknown as EventBus;
  return { bus, sent };
}

describe('the write lease (MCP-SERVER-PLAN 6.3)', () => {
  it('lets one app renew its lease and refuses a second one, naming the first', async () => {
    const lease = new McpLeaseService(fakeRedis(), fakeBus().bus);
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    const refused = await lease
      .acquire('p1', 'g2', 'Cursor', 'owner')
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(McpToolError);
    expect((refused as McpToolError).code).toBe('PROJECT_BUSY');
    expect((refused as McpToolError).message).toContain('Claude Code');
    await lease.acquire('p2', 'g2', 'Cursor', 'owner');
  });

  it('ends on Take over, and the app that held it is refused until it runs out', async () => {
    const lease = new McpLeaseService(fakeRedis(), fakeBus().bus);
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    expect(await lease.takeOver('p1', 'owner')).toMatchObject({
      grantId: 'g1',
      clientName: 'Claude Code',
    });
    expect(await lease.holder('p1')).toBeNull();
    const refused = await lease
      .acquire('p1', 'g1', 'Claude Code', 'owner')
      .catch((error: unknown) => error);
    expect((refused as McpToolError).message).toContain('took over');
    await lease.acquire('p1', 'g2', 'Cursor', 'owner');
    expect(await lease.takeOver('nobody', 'owner')).toBeNull();
  });

  it("tells the owner's screens when an app takes the project, hands it back, or the owner takes over (MF5)", async () => {
    const { bus, sent } = fakeBus();
    const lease = new McpLeaseService(fakeRedis(), bus);
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    // A renewal by the same app changes nothing on screen.
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    expect(sent).toEqual([['owner', 'p1']]);
    await lease.release('p1', 'g2', 'owner');
    expect(sent).toHaveLength(1);
    await lease.release('p1', 'g1', 'owner');
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    await lease.takeOver('p1', 'owner');
    expect(sent).toEqual([
      ['owner', 'p1'],
      ['owner', 'p1'],
      ['owner', 'p1'],
      ['owner', 'p1'],
    ]);
  });

  it('keeps working when the event stream is down', async () => {
    const bus = {
      publishProject: () => Promise.reject(new Error('redis down')),
    } as unknown as EventBus;
    const lease = new McpLeaseService(fakeRedis(), bus);
    await lease.acquire('p1', 'g1', 'Claude Code', 'owner');
    expect(await lease.holder('p1')).toMatchObject({ grantId: 'g1' });
  });
});
