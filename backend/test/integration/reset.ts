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
  // YOUR-AI-PLAN YA6.2: the core's default is the chat off; tests run it on, as the hosted product pins it (its own
  // migration). The switch's own tests delete this row to see the default.
  await dataSource.query(
    `INSERT INTO platform_settings ("key", "value", "updatedAt") VALUES ('builderChat.enabled', 'true', now())`,
  );
}

export async function closeResetStateConnection(): Promise<void> {
  await redis?.quit();
  redis = undefined;
}
