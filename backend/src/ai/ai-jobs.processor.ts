import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AiUsageService } from './ai-usage.service';

/** Consumes the `ai` queue (B7.3.4): the daily usage report. Registered only in `WorkerModule`, never in the api
 * process. (The template suggestion drafts it also ran were removed with the templates, OPEN-ISSUES O30.) */
@Processor(QUEUE_NAMES.ai)
export class AiJobsProcessor extends WorkerHost {
  constructor(private readonly aiUsage: AiUsageService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'daily-report') {
      await this.aiUsage.dailyReport();
    }
  }
}
