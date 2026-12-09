import { Global, Module, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');
export const REDIS_SUBSCRIBER = Symbol('REDIS_SUBSCRIBER');

class RedisClients implements OnModuleDestroy {
  constructor(
    public readonly client: Redis,
    public readonly subscriber: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.client.quit(), this.subscriber.quit()]);
  }
}

/**
 * Separate connections for commands and pub/sub (B1.5.1): a subscribed connection can't issue other
 * commands, so `EventBus` needs its own. BullMQ manages its own connections via `QueueModule`.
 */
@Global()
@Module({
  imports: [AppConfigModule.forRoot({ requiredGroups: [] })],
  providers: [
    {
      provide: RedisClients,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const { REDIS_URL } = config.get('redis');
        return new RedisClients(new Redis(REDIS_URL), new Redis(REDIS_URL));
      },
    },
    {
      provide: REDIS_CLIENT,
      inject: [RedisClients],
      useFactory: (redis: RedisClients) => redis.client,
    },
    {
      provide: REDIS_SUBSCRIBER,
      inject: [RedisClients],
      useFactory: (redis: RedisClients) => redis.subscriber,
    },
  ],
  exports: [REDIS_CLIENT, REDIS_SUBSCRIBER],
})
export class RedisModule {}
