import Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import { truncateAllTables } from './truncate';

let redis: Redis | undefined;

/**
 * Truncates every table *and* flushes Redis between tests. Without the flush, per-IP throttler counters
 * (and anything else keyed in Redis) leak across test files that share the same client IP within the
 * same window — one file's deliberate rate-limit test can otherwise starve every file that runs after it.
 */
export async function resetState(dataSource: DataSource): Promise<void> {
  redis ??= new Redis(process.env.REDIS_URL!);
  await Promise.all([truncateAllTables(dataSource), redis.flushdb()]);
}

export async function closeResetStateConnection(): Promise<void> {
  await redis?.quit();
  redis = undefined;
}
