import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';

/**
 * `publish-lock:{projectId}` (B10.2.1 step 5): serializes concurrent publishes for one project so
 * the atomic go-live transaction (B10.2.3) never races itself across two BullMQ workers. A simple
 * `SET NX PX` + token-checked `DEL` is enough here — publishes are already serialized per project by the
 * queue's own per-project concurrency in practice, this is the belt-and-suspenders guard against a stuck
 * job being retried while its own lock is still held.
 */
@Injectable()
export class PublishLock {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  private key(projectId: string): string {
    return `publish-lock:${projectId}`;
  }

  /** Returns a release function, or `null` if the lock is already held. */
  async acquire(projectId: string, ttlMs = 60_000): Promise<(() => Promise<void>) | null> {
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const result = await this.redis.set(this.key(projectId), token, 'PX', ttlMs, 'NX');
    if (result !== 'OK') {
      return null;
    }
    return async () => {
      const script = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`;
      await this.redis.eval(script, 1, this.key(projectId), token);
    };
  }
}
