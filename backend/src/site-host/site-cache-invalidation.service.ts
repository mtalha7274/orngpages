import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_SUBSCRIBER } from '../redis/redis.module';
import { HostResolverService } from './host-resolver.service';

export const SITE_CACHE_INVALIDATE_CHANNEL = 'site-cache:invalidate';

interface InvalidateMessage {
  hosts: string[];
}

/** Subscribes every `sites` instance to `site-cache:invalidate` (B10.3.2, B10.7.3) — published on publish,
 * rollback, unpublish, slug change and domain change so every instance drops its stale cache entries. */
@Injectable()
export class SiteCacheInvalidationService implements OnModuleInit {
  private readonly logger = new Logger('sites');

  constructor(
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
    private readonly hostResolver: HostResolverService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.subscriber.on('message', (channel: string, message: string) => {
      if (channel !== SITE_CACHE_INVALIDATE_CHANNEL) {
        return;
      }
      try {
        const { hosts } = JSON.parse(message) as InvalidateMessage;
        for (const host of hosts) {
          this.hostResolver.invalidate(host);
        }
      } catch (error) {
        this.logger.warn(
          'site_cache_invalidate.bad_message',
          error instanceof Error ? error.stack : error,
        );
      }
    });
    await this.subscriber.subscribe(SITE_CACHE_INVALIDATE_CHANNEL);
  }
}
