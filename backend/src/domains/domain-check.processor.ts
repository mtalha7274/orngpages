import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';
import { DomainsService } from './domains.service';

/** Consumes the `domains` queue (B12.4): `check` runs one connection's DNS/reachability check, `sweep`
 * enqueues every connection whose `nextCheckAt` is due. Registered only in `DomainProcessingModule` — never
 * in the api process. */
@Processor(QUEUE_NAMES.domains)
export class DomainCheckProcessor extends WorkerHost {
  constructor(private readonly domains: DomainsService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'check') {
      const { connectionId } = job.data as { connectionId: string };
      await this.domains.runScheduledCheck(connectionId);
      return;
    }
    if (job.name === 'sweep') {
      await this.domains.enqueueDueChecks();
    }
  }
}
