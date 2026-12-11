import type { ServerEvent } from '@repo/shared';
import type Redis from 'ioredis';
import { describe, expect, it } from 'vitest';
import type { ProjectAccess } from '../edition/ports';
import { EventBus } from './event-bus.service';

/** A Redis that records which people's channels got an event. */
function fakeRedis(): { client: Redis; subscriber: Redis; channels: string[] } {
  const channels: string[] = [];
  const client = {
    xadd: () => Promise.resolve('1-0'),
    expire: () => Promise.resolve(1),
    publish: (channel: string) => {
      channels.push(channel);
      return Promise.resolve(1);
    },
  } as unknown as Redis;
  const subscriber = { on: () => undefined } as unknown as Redis;
  return { client, subscriber, channels };
}

const access = (members: string[]) =>
  ({ members: () => Promise.resolve(members) }) as unknown as ProjectAccess;

describe('EventBus.publishProject (TEAMS-PLAN TM1.4)', () => {
  const event: ServerEvent = { type: 'project.changed', projectId: 'p1', parts: ['log'] };

  it('tells the owner and everyone the project is shared with, once each', async () => {
    const redis = fakeRedis();
    const bus = new EventBus(redis.client, redis.subscriber, access(['m1', 'm2', 'owner']));
    await bus.publishProject({ id: 'p1', userId: 'owner' }, event);
    expect(redis.channels.toSorted()).toEqual(['user:m1', 'user:m2', 'user:owner']);
  });

  it('tells only the owner without the edition ports (the sites host)', async () => {
    const redis = fakeRedis();
    const bus = new EventBus(redis.client, redis.subscriber);
    await bus.publishProject({ id: 'p1', userId: 'owner' }, event);
    expect(redis.channels).toEqual(['user:owner']);
  });
});
