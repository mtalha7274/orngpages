import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Job, Queue } from 'bullmq';
import { EntitlementModule } from '../plans/entitlement.module';
import { ProjectEntity } from '../database/entities';
import { PublishProcessingModule } from '../publishing/publish-processing.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { RetentionService } from './retention.service';

const RETENTION_SWEEP = 'project-retention-sweep';

/** OFFER-PLAN OF7's daily sweep (worker only). */
@Processor(QUEUE_NAMES.retention)
export class RetentionProcessor extends WorkerHost {
  private readonly logger = new Logger(RetentionProcessor.name);

  constructor(private readonly retention: RetentionService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === RETENTION_SWEEP) {
      await this.retention.run();
      return;
    }
    this.logger.warn(`retention.unknown_job ${job.name}`);
  }
}

/** Worker side of OFFER-PLAN OF7: deleting projects after a plan ends or on an inactive Free account. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    EntitlementModule,
    PublishProcessingModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.retention }),
  ],
  providers: [RetentionService, RetentionProcessor],
})
export class RetentionProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.retention) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // Daily at 03:40 UTC. Projects it deletes are purged for good 7 days later by the nightly purge (04:00).
    await this.queue.upsertJobScheduler(
      'project-retention-sweep',
      { pattern: '40 3 * * *' },
      { name: RETENTION_SWEEP },
    );
  }
}
