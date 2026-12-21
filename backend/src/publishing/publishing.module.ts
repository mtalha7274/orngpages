import { SupabaseModule } from '../integrations/supabase/supabase.module';
import { OrngBotIntegrationModule } from '../integrations/orngbot/orngbot-integration.module';
import { SeoRedirectsModule } from '../seo/seo-redirects.module';
import { AppDbModule } from '../apps/app-db.module';
import { CodeModule } from '../code/code.module';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { AssetsModule } from '../assets/assets.module';
import { AuthModule } from '../auth/auth.module';
import {
  AgentRunEntity,
  CodeVersionEntity,
  DeploymentEntity,
  DomainConnectionEntity,
  ProjectEntity,
} from '../database/entities';
import { AgentStoreModule } from '../agent/agent-store.module';
import { PROJECT_PURGE_JOB, SITE_ADDRESS_SWEEP_JOB } from './project-jobs';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { CDN_PURGER, cdnPurgerFactory } from './cdn-purger';
import { AppConfigService } from '../config/app-config.service';
import { DeploymentsController } from './deployments.controller';
import { DeploymentsService } from './deployments.service';
import { PublishLock } from './publish-lock';
import { PublishReadinessService } from './publish-readiness.service';
import { StoreOwnerModule } from '../apps/store/store-owner.module';
import { AppRecordsModule } from '../apps/app-records.module';

/** Api-process module: readiness, publishing, status lookup and unpublish. Enqueues onto the `publishing`
 * queue and schedules the nightly retention sweep — both consumed only by `PublishProcessingModule` in the
 * worker (B10.2, B10.5). */
@Module({
  imports: [
    OrngBotIntegrationModule,
    SupabaseModule,
    // SECURITY-FIXES-PLAN SF1.1: the scam check `DeploymentsService.create` calls.
    StoreOwnerModule,
    AppRecordsModule,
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
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }, { name: QUEUE_NAMES.integrations }),
    AuthModule,
    AssetsModule,
    NotificationsModule,
  ],
  controllers: [DeploymentsController],
  providers: [
    DeploymentsService,
    PublishReadinessService,
    PublishLock,
    ProjectLifecycleService,
    { provide: CDN_PURGER, inject: [AppConfigService], useFactory: cdnPurgerFactory },
  ],
  exports: [DeploymentsService, PublishReadinessService, ProjectLifecycleService],
})
export class PublishingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue) {}

  /** B10.2.6: nightly at 03:30, offset from the assets orphan sweep (03:00) to spread storage load. */
  async onModuleInit(): Promise<void> {
    await this.publishQueue.upsertJobScheduler(
      'deployment-retention-sweep',
      { pattern: '30 3 * * *' },
      { name: 'retention-sweep' },
    );
    // ANALYTICS-SEO-PLAN AS1.1.4: nightly at 04:45, live sites whose pages name an old address are re-rendered.
    await this.publishQueue.upsertJobScheduler(
      'site-address-sweep',
      { pattern: '45 4 * * *' },
      { name: SITE_ADDRESS_SWEEP_JOB },
    );
    // MULTI-PROJECT M1.3: sites deleted more than the restore window ago are removed for good, nightly at 04:00.
    await this.publishQueue.upsertJobScheduler(
      'project-purge-sweep',
      { pattern: '0 4 * * *' },
      { name: PROJECT_PURGE_JOB },
    );
  }
}
