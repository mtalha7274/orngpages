import { type DynamicModule, Module } from '@nestjs/common';
import { AiSettingsModule } from './ai-settings/ai-settings.module';
import { InstallKeysModule } from './install-keys/install-keys.module';
import { AppApiModule } from './apps/app-api/app-api.module';
import { AppConfigModule } from './config/app-config.module';
import { AppLoggerModule } from './common/logging/logger.module';
import { AppThrottlerModule } from './common/throttler.module';
import { GLOBAL_PROVIDERS } from './common/global-providers';
import { DatabaseModule } from './database/database.module';
import type { Edition } from './edition/edition';
import { EventsModule } from './events/events.module';
import { QueueModule } from './queue/queue.module';
import { SiteHostModule } from './site-host/site-host.module';
import { SitesHealthController } from './site-host/sites-health.controller';
import { StorageModule } from './storage/storage.module';

/** The sites process's root (OPEN-SOURCE-PLAN OS1.3): published sites, with the edition's hosted-only routes first
 * (they must match before the serving controller's catch-all). `sites.module.ts` is the hosted product's. */
@Module({})
export class SitesRootModule {
  /** `withAppApi` (DY1.5, `APP_API_IN_SITES` in development): the App API runs here too, its `/_api` routes matched
   * before the serving controller's catch-all. */
  static register(edition: Edition, options: { withAppApi?: boolean } = {}): DynamicModule {
    return {
      module: SitesRootModule,
      imports: [
        ...(options.withAppApi ? [AppApiModule] : []),
        AppConfigModule.forRoot({
          requiredGroups: ['core', 'db', 'redis', 'storage', 'spam', 'hosting'],
        }),
        AppLoggerModule,
        AppThrottlerModule,
        DatabaseModule.forRoot(edition.entities),
        AiSettingsModule,
        InstallKeysModule,
        QueueModule,
        EventsModule,
        StorageModule,
        ...edition.sites,
        SiteHostModule,
      ],
      controllers: [SitesHealthController],
      providers: [...GLOBAL_PROVIDERS],
    };
  }
}
