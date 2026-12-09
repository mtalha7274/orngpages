import { OrngBotIntegrationModule } from '../integrations/orngbot/orngbot-integration.module';
import { SeoRedirectsModule } from '../seo/seo-redirects.module';
import { AppRecordsModule } from '../apps/app-records.module';
import { AppDbModule } from '../apps/app-db.module';
import { DataRefreshProcessor } from './data-refresh.processor';
import { CodeModule } from '../code/code.module';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AssetsModule } from '../assets/assets.module';
import {
  AgentRunEntity,
  CodeVersionEntity,
  DeploymentEntity,
  DomainConnectionEntity,
  ProjectEntity,
} from '../database/entities';
import { AgentStoreModule } from '../agent/agent-store.module';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AppConfigService } from '../config/app-config.service';
import { CDN_PURGER, cdnPurgerFactory } from './cdn-purger';
import { DeploymentsService } from './deployments.service';
import { PublishLock } from './publish-lock';
import { PublishProcessor } from './publish.processor';
import { PublishReadinessService } from './publish-readiness.service';
import { StoreOwnerModule } from '../apps/store/store-owner.module';
import { TemplateThumbnailsModule } from '../templates/template-thumbnails.module';

/** Worker-process counterpart of `PublishingModule`: consumes the `publishing` queue (B10.2.2, B10.2.6). No
 * controller; never imported by the api process. */
@Module({
  imports: [
    OrngBotIntegrationModule,
    // SECURITY-FIXES-PLAN SF1.1: the scam check `DeploymentsService.create` calls.
    StoreOwnerModule,
    TypeOrmModule.forFeature([
      DeploymentEntity,
      ProjectEntity,
      CodeVersionEntity,
      DomainConnectionEntity,
      AgentRunEntity,
    ]),
    AgentStoreModule,
    CodeModule,
    SeoRedirectsModule,
    AppDbModule,
    AppRecordsModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }, { name: QUEUE_NAMES.integrations }),
    BullModule.registerQueue({ name: QUEUE_NAMES.apps }),
    AssetsModule,
    NotificationsModule,
    TemplateThumbnailsModule,
  ],
  providers: [
    DeploymentsService,
    PublishReadinessService,
    PublishLock,
    ProjectLifecycleService,
    PublishProcessor,
    DataRefreshProcessor,
    { provide: CDN_PURGER, inject: [AppConfigService], useFactory: cdnPurgerFactory },
  ],
  // OFFER-PLAN OF7: the retention sweep deletes projects the owner's own way.
  exports: [ProjectLifecycleService],
})
export class PublishProcessingModule {}
