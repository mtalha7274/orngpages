import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  DeploymentEntity,
  DomainConnectionEntity,
  ProjectBackendEntity,
  ProjectEntity,
} from '../database/entities';
import { RedisModule } from '../redis/redis.module';
import { DeploymentManifestCacheService } from './deployment-manifest-cache.service';
import { FormIngestionController } from './form-ingestion.controller';
import { AnalyticsCollectionModule } from '../analytics/analytics-collection.module';
import { FormIngestionModule } from './form-ingestion.module';
import { HostResolutionModule } from './host-resolution.module';
import { SiteFileCacheService } from './site-file-cache.service';
import { SiteEmailLinkController } from './site-email-link.controller';
import { SiteServingController } from './site-serving.controller';
import { SiteStatsController } from './site-stats.controller';
import { TlsAskController } from './tls-ask.controller';
import { TurnstileVerifier } from '../common/turnstile';
import { WellKnownController } from './well-known.controller';

/**
 * `sites` process only (B10.3, B11.1, B12.4.3/.5): host resolution, caching, static-file serving, form
 * ingestion, and the domain-verification endpoints. `FormIngestionController`/`WellKnownController`/
 * `TlsAskController` are listed before `SiteServingController` so their specific routes are tried first —
 * the serving controller's catch-all would otherwise 405/404 them.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectEntity,
      DeploymentEntity,
      DomainConnectionEntity,
      ProjectBackendEntity,
    ]),
    RedisModule,
    HostResolutionModule,
    FormIngestionModule,
    AnalyticsCollectionModule,
  ],
  controllers: [
    FormIngestionController,
    SiteStatsController,
    SiteEmailLinkController,
    WellKnownController,
    TlsAskController,
    SiteServingController,
  ],
  providers: [SiteFileCacheService, DeploymentManifestCacheService, TurnstileVerifier],
})
export class SiteHostModule {}
