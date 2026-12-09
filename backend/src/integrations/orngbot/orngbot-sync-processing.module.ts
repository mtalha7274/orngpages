import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Job, Queue } from 'bullmq';
import { CodeModule } from '../../code/code.module';
import { ContactsModule } from '../../contacts/contacts.module';
import {
  DeploymentEntity,
  PlatformSettingEntity,
  ProjectEntity,
  ProjectIntegrationEntity,
} from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { ORNGBOT_JOBS, type OrngBotSyncJob } from './jobs';
import type { OrngBotRevokeKeyJob } from './key-revocation';
import { OrngBotConnectClient } from './orngbot-connect.service';
import { OrngBotIntegrationModule } from './orngbot-integration.module';
import { OrngBotSyncService } from './orngbot-sync.service';

/** One project's pages at a time: OrngBot reads each page as it arrives. */
@Processor(QUEUE_NAMES.integrations, { concurrency: 1 })
export class OrngBotSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(OrngBotSyncProcessor.name);

  constructor(
    private readonly sync: OrngBotSyncService,
    private readonly connect: OrngBotConnectClient,
  ) {
    super();
  }

  async process(job: Job<OrngBotSyncJob | OrngBotRevokeKeyJob>): Promise<void> {
    if (job.name === ORNGBOT_JOBS.syncMemory) return this.sync.sync(job.data.projectId);
    if (job.name === ORNGBOT_JOBS.leadsSweep) return this.sync.sweepLeads();
    if (job.name === ORNGBOT_JOBS.revokeKey) {
      return this.connect.revokeSealed(job.data as OrngBotRevokeKeyJob);
    }
    this.logger.warn(`integrations.unknown_job ${job.name}`);
  }
}

/** BA7.4: the worker's half of the OrngBot integration. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectIntegrationEntity,
      ProjectEntity,
      DeploymentEntity,
      PlatformSettingEntity,
    ]),
    BullModule.registerQueue({ name: QUEUE_NAMES.integrations }),
    OrngBotIntegrationModule,
    ContactsModule,
    CodeModule,
  ],
  // OC2.10: the Connect client gives back keys let go of in a move, a purge or an account deletion.
  providers: [OrngBotSyncService, OrngBotSyncProcessor, OrngBotConnectClient],
})
export class OrngBotSyncProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.integrations) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // PK3.1: bot leads reach the project's Leads within a few minutes (webhooks later, BA9.1).
    await this.queue.upsertJobScheduler(
      ORNGBOT_JOBS.leadsSweep,
      { pattern: '*/5 * * * *' },
      { name: ORNGBOT_JOBS.leadsSweep },
    );
  }
}
