import { Module } from '@nestjs/common';
import { EventsModule } from './events.module';
import { EventsController } from './events.controller';
import { EventsStreamRegistry } from './events-stream.service';

/** Api-process-only: mounts `GET /events` (B11.6). `JwtAuthGuard` is already global (B3.3.1), so this route
 * needs no guard of its own — it's only kept out of `EventsModule` (which is `@Global()` and reachable from
 * the `sites` process too) so that process's real HTTP listener never routes it. */
@Module({
  imports: [EventsModule],
  controllers: [EventsController],
  providers: [EventsStreamRegistry],
})
export class EventsApiModule {}
