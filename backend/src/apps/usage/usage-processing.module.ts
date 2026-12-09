import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EntitlementModule } from '../../plans/entitlement.module';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { AppDbModule } from '../app-db.module';
import { AllowanceNoticesService } from './allowance-notices.service';
import { EmailMeteringService } from './email-metering.service';
import { LimitChecksService } from './limit-checks.service';
import { USAGE_JOBS, UsageProcessor } from './usage.processor';

/** Worker side of OFFER-PLAN's allowances: email metering (daily), safety ceilings and warnings (hourly). */
@Module({
  imports: [AppDbModule, EntitlementModule, BullModule.registerQueue({ name: QUEUE_NAMES.usage })],
  providers: [UsageProcessor, LimitChecksService, EmailMeteringService, AllowanceNoticesService],
})
export class UsageProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.usage) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // OF6.4 / OF3.4: hourly, at :10.
    await this.queue.upsertJobScheduler(
      'usage-limit-checks',
      { pattern: '10 * * * *' },
      { name: USAGE_JOBS.limitChecks },
    );
    // OF3.3: daily at 00:20 UTC, so the 1st settles the month that just ended.
    await this.queue.upsertJobScheduler(
      'usage-email-metering',
      { pattern: '20 0 * * *' },
      { name: USAGE_JOBS.emailMetering },
    );
  }
}
