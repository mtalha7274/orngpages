import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';
import { FailOpenThrottlerGuard } from './fail-open-throttler.guard';

/**
 * A single `default` throttler (120/min per user or IP), applied globally via `ThrottlerGuard`. Its
 * tracking key is already scoped per controller+handler (`@nestjs/throttler`'s default `generateKey`), so a
 * stricter route doesn't need a separate named bucket — it just overrides the same `default` throttler's
 * limit for its own handler with `@Throttle({ default: { limit: 10, ttl: 60_000 } })` (used for `auth` 10/min,
 * `chat` 20/min, `forms` 5/min per IP+project, `domain-check` 6/min in B3/B9/B11/B12).
 *
 * (Registering `auth`/`chat`/`forms`/`domain-check` as *additional* named throttlers here would apply all of
 * them, independently, to every route — the strictest one would then cap unrelated endpoints too.)
 */
@Module({
  imports: [
    AppConfigModule.forRoot({ requiredGroups: [] }),
    ThrottlerModule.forRootAsync({
      imports: [AppConfigModule.forRoot({ requiredGroups: [] })],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
        storage: new ThrottlerStorageRedisService(config.get('redis').REDIS_URL),
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: FailOpenThrottlerGuard }],
})
export class AppThrottlerModule {}
