import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';
import { RedisModule } from '../redis/redis.module';
import { AnalyticsFlushService } from './flush.service';

export const ANALYTICS_FLUSH_JOB = 'analytics-flush';

/** ANALYTICS-SEO-PLAN AS2.3: the worker's every-minute flush of visit counters. */
@Processor(QUEUE_NAMES.analytics)
export class AnalyticsProcessor extends WorkerHost {
  private readonly logger = new Logger(AnalyticsProcessor.name);

  constructor(private readonly flusher: AnalyticsFlushService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name !== ANALYTICS_FLUSH_JOB) {
      return;
    }
    const flushed = await this.flusher.flush();
    if (flushed > 0) {
      this.logger.debug(`analytics.flushed sites=${flushed}`);
    }
  }
}

@Module({
  imports: [RedisModule, BullModule.registerQueue({ name: QUEUE_NAMES.analytics })],
  providers: [AnalyticsFlushService, AnalyticsProcessor],
})
export class AnalyticsProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.analytics) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      ANALYTICS_FLUSH_JOB,
      { every: 60_000 },
      { name: ANALYTICS_FLUSH_JOB, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  }
}
