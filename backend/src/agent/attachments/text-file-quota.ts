import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';

/** FA3.4: characters a project may attach to its chats in a day (UTC), so the chat isn't free storage. */
export const TEXT_FILE_CHARS_PER_PROJECT_DAY = 2_000_000;

/** FA3.4: the per-project daily cap on attached characters. Fails open: Redis down never blocks a message. */
@Injectable()
export class TextFileQuota {
  private readonly logger = new Logger(TextFileQuota.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** Counts `chars` against today's cap, or throws 429 (and counts nothing) when they would go over it. */
  async charge(projectId: string, chars: number, now = new Date()): Promise<void> {
    if (chars <= 0) return;
    const key = `chat-files:chars:${projectId}:${now.toISOString().slice(0, 10)}`;
    let total: number;
    try {
      const results = await this.redis
        .multi()
        .incrby(key, chars)
        .expire(key, 2 * 86_400)
        .exec();
      total = Number(results?.[0]?.[1] ?? 0);
    } catch (error) {
      this.logger.warn(`chat-files.quota.unavailable projectId=${projectId} ${String(error)}`);
      return;
    }
    if (total > TEXT_FILE_CHARS_PER_PROJECT_DAY) {
      await this.redis.decrby(key, chars).catch(() => 0);
      throw new HttpException(
        {
          code: 'TEXT_FILES_DAILY_LIMIT',
          message: "You've attached a lot of files today. You can attach more tomorrow.",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
