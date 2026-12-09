import { AnalyticsCollectionModule } from '../../analytics/analytics-collection.module';
import { Module } from '@nestjs/common';
import { MailModule } from '../../mail/mail.module';
import { RedisModule } from '../../redis/redis.module';
import { StorageModule } from '../../storage/storage.module';
import { HostResolutionModule } from '../../site-host/host-resolution.module';
import { AppDbModule } from '../app-db.module';
import { AppUsageModule } from '../usage/app-usage.module';
import { AppSiteService } from '../app-api/app-site.service';
import { RuntimeAuthService } from './runtime-auth.service';
import { RuntimeDataService } from './runtime-data.service';
import { RuntimeSiteGuard } from './runtime-site.guard';
import { RuntimeController } from './runtime.controller';

@Module({
  imports: [
    AppDbModule,
    AppUsageModule,
    RedisModule,
    MailModule,
    StorageModule,
    HostResolutionModule,
    AnalyticsCollectionModule,
  ],
  providers: [AppSiteService, RuntimeAuthService, RuntimeDataService, RuntimeSiteGuard],
  controllers: [RuntimeController],
  // AI-KEYS-PLAN AK3.3: the AI door (`AppAiModule`) reads the same site and visitor.
  exports: [RuntimeAuthService, RuntimeDataService, RuntimeSiteGuard, AppSiteService],
})
export class GeneralAppsModule {}
