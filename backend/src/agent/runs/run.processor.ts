import { Processor, WorkerHost } from '@nestjs/bullmq';
import { type BeforeApplicationShutdown, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job } from 'bullmq';
import { AppConfigService } from '../../config/app-config.service';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { AgentRunner } from '../runner/agent-runner';
import { RunAbortService } from './run-abort.service';
import { AGENT_COMPACT_JOB, AGENT_RUN_JOB, AGENT_WATCHDOG_JOB } from './run.service';
import { RunWatchdogService } from './run-watchdog.service';
import { ManualCompaction } from '../context/manual-compaction';

/** Consumes the `agent` queue in the worker process (A5.4): one job per run, plus the watchdog sweep.
 * Concurrency comes from `AGENT_WORKER_CONCURRENCY`; runs are I/O-bound, so several share a process. */
@Processor(QUEUE_NAMES.agent)
export class AgentRunProcessor
  extends WorkerHost
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  constructor(
    private readonly runner: AgentRunner,
    private readonly compactor: ManualCompaction,
    private readonly watchdog: RunWatchdogService,
    private readonly abortService: RunAbortService,
    private readonly config: AppConfigService,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.get('ai').AGENT_WORKER_CONCURRENCY;
  }

  /** Deploy safety (A5.8): stop in-flight runs so they end as `INTERRUPTED` instead of hanging. */
  beforeApplicationShutdown(): void {
    this.abortService.abortAll();
  }

  async process(
    job: Job<{ runId?: string; sessionId?: string; trigger?: 'MANUAL' | 'AUTO' }>,
  ): Promise<void> {
    if (job.name === AGENT_COMPACT_JOB && job.data.sessionId) {
      await this.compactor.compact(job.data.sessionId, job.data.trigger);
      return;
    }
    if (job.name === AGENT_WATCHDOG_JOB) {
      await this.watchdog.sweep();
      return;
    }
    if (job.name === AGENT_RUN_JOB && job.data.runId) {
      await this.runner.run(job.data.runId);
    }
  }
}
