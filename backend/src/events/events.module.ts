import { Global, Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { EventBus } from './event-bus.service';

/**
 * `EventBus` only. `@Global()` so it stays injectable everywhere it already is (chat, publishing,
 * notifications, domains, …) without every module importing `EventsModule` directly.
 *
 * No controller here on purpose: this module is reachable from every process, including the `sites`
 * process — which, unlike the worker, *does* start a real HTTP listener, so a controller registered here
 * would actually be routable. `EventsApiModule` adds `GET /events` for the api process only.
 */
@Global()
@Module({
  imports: [RedisModule],
  providers: [EventBus],
  exports: [EventBus],
})
export class EventsModule {}
