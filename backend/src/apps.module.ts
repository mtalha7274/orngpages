import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AppApiModule } from './apps/app-api/app-api.module';
import { AppLoggerModule } from './common/logging/logger.module';
import { AppThrottlerModule } from './common/throttler.module';
import { GLOBAL_PROVIDERS } from './common/global-providers';
import { AppConfigModule } from './config/app-config.module';
import { AppConfigService } from './config/app-config.service';
import { DatabaseModule } from './database/database.module';
import { SitesHealthController } from './site-host/sites-health.controller';

/** DYNAMIC-SITES-PLAN DY1.5: the `apps` process. `/_api/*` for every site host, nothing else. */
@Module({
  imports: [
    AppConfigModule.forRoot({ requiredGroups: ['core', 'db', 'redis', 'spam', 'store'] }),
    AppLoggerModule,
    AppThrottlerModule,
    DatabaseModule.forRoot(),
    // Producers only (order jobs); no Bull Board on the internet-facing process.
    BullModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        connection: { url: config.get('redis').REDIS_URL },
      }),
    }),
    AppApiModule,
  ],
  controllers: [SitesHealthController],
  providers: [...GLOBAL_PROVIDERS],
})
export class AppsModule {}
