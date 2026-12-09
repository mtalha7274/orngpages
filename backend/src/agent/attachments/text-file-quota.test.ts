import { HttpException } from '@nestjs/common';
import type Redis from 'ioredis';
import { describe, expect, it } from 'vitest';
import { TEXT_FILE_CHARS_PER_PROJECT_DAY, TextFileQuota } from './text-file-quota';

function fakeRedis(failing = false) {
  const counts = new Map<string, number>();
  const redis = {
    multi() {
      const ops: (() => [null, number])[] = [];
      const chain = {
        incrby(key: string, by: number) {
          ops.push(() => {
            counts.set(key, (counts.get(key) ?? 0) + by);
            return [null, counts.get(key)!];
          });
          return chain;
        },
        expire() {
          ops.push(() => [null, 1]);
          return chain;
        },
        async exec() {
          if (failing) throw new Error('down');
          return ops.map((op) => op());
        },
      };
      return chain;
    },
    async decrby(key: string, by: number) {
      counts.set(key, (counts.get(key) ?? 0) - by);
      return counts.get(key);
    },
  };
  return { redis: redis as unknown as Redis, counts };
}

describe('TextFileQuota (FA3.4)', () => {
  const day = new Date('2026-11-07T12:00:00Z');

  it('counts characters per project per day and refuses past the cap', async () => {
    const { redis, counts } = fakeRedis();
    const quota = new TextFileQuota(redis);
    await quota.charge('p1', TEXT_FILE_CHARS_PER_PROJECT_DAY - 10, day);
    await expect(quota.charge('p1', 11, day)).rejects.toBeInstanceOf(HttpException);
    // The refused message isn't counted, so a smaller one still fits.
    await quota.charge('p1', 10, day);
    expect(counts.get('chat-files:chars:p1:2026-11-07')).toBe(TEXT_FILE_CHARS_PER_PROJECT_DAY);
    // Another project, or the next day, starts again.
    await quota.charge('p2', 100, day);
    await quota.charge('p1', 100, new Date('2026-11-08T00:00:01Z'));
  });

  it('says so in plain words with a 429', async () => {
    const quota = new TextFileQuota(fakeRedis().redis);
    const error = await quota
      .charge('p1', TEXT_FILE_CHARS_PER_PROJECT_DAY + 1, day)
      .catch((caught: HttpException) => caught);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toEqual({
      code: 'TEXT_FILES_DAILY_LIMIT',
      message: "You've attached a lot of files today. You can attach more tomorrow.",
    });
  });

  it('fails open when Redis is down', async () => {
    const quota = new TextFileQuota(fakeRedis(true).redis);
    await expect(quota.charge('p1', TEXT_FILE_CHARS_PER_PROJECT_DAY * 2, day)).resolves.toBe(
      undefined,
    );
  });
});
