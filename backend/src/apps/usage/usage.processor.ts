import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { EmailMeteringService } from './email-metering.service';
import { LimitChecksService } from './limit-checks.service';

export const USAGE_JOBS = {
  limitChecks: 'limit-checks',
  emailMetering: 'email-metering',
} as const;

/** OFFER-PLAN's scheduled usage jobs (worker only). */
@Processor(QUEUE_NAMES.usage)
export class UsageProcessor extends WorkerHost {
  private readonly logger = new Logger(UsageProcessor.name);

  constructor(
    private readonly limits: LimitChecksService,
    private readonly emails: EmailMeteringService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case USAGE_JOBS.limitChecks:
        await this.limits.run();
        return;
      case USAGE_JOBS.emailMetering:
        await this.emails.run();
        return;
      default:
        this.logger.warn(`usage.unknown_job ${job.name}`);
    }
  }
}
