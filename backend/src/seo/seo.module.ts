import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ProjectEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { SearchSettingsService } from './search-settings.service';
import { SeoController } from './seo.controller';
import { SeoRedirectsModule } from './seo-redirects.module';
import { SeoReviewModule } from './seo-review.module';

/**
 * ANALYTICS-SEO-PLAN: the api side of SEO & AI search. The renderer's parts live in `render/`, redirects in
 * `SeoRedirectsModule` (used by code saves and publishing). Its own `ProjectAccessGuard`, as `DomainsModule` does.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }),
    AuthModule,
    SeoReviewModule,
    SeoRedirectsModule,
  ],
  controllers: [SeoController],
  providers: [SearchSettingsService, ProjectAccessGuard],
  exports: [SearchSettingsService],
})
export class SeoModule {}
