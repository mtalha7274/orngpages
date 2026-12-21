import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { SupabaseAppService } from './supabase-app.service';
import { SupabaseChangesService } from './supabase-changes.service';
import { SupabaseModule } from './supabase.module';

const SETTLE_JOB = 'settle';
const SETTLE_EVERY_MS = 3 * 60_000;

@Processor(QUEUE_NAMES.backends, { concurrency: 1 })
export class SupabaseProcessor extends WorkerHost {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly app: SupabaseAppService,
    private readonly changes: SupabaseChangesService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (!this.app.available) return;
    if (job.name === SETTLE_JOB) return this.changes.settle();
    this.logger.warn(`supabase.unknown_job ${job.name}`);
  }
}

/** EXTERNAL-BACKEND-PLAN EB4.2: the worker's half: finishing changes whose answer was lost. Idle without the env. */
@Module({
  imports: [SupabaseModule, BullModule.registerQueue({ name: QUEUE_NAMES.backends })],
  providers: [SupabaseProcessor],
})
export class SupabaseProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.backends) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'supabase-settle',
      { every: SETTLE_EVERY_MS },
      { name: SETTLE_JOB, opts: { removeOnComplete: 20, removeOnFail: 50 } },
    );
  }
}
