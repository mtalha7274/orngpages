import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppRecordsService } from '../apps/app-records.service';
import { DATA_REFRESH_JOB } from '../apps/data-refresh.scheduler';
import { QUEUE_NAMES } from '../queue/queue-names';
import { DeploymentsService } from './deployments.service';

/** A busy site (a publish holds its lock) or records that changed mid-render get another pass after this. */
const RETRY_DELAY_MS = 10_000;

/** DY2.6: the nightly Undo-window sweep. */
export const APP_RECORDS_SWEEP_JOB = 'app-records-sweep';

/** DYNAMIC-SITES-PLAN DY2.4: consumes the `apps` queue (data refreshes, the nightly sweep). Worker only. */
@Processor(QUEUE_NAMES.apps)
export class DataRefreshProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(DataRefreshProcessor.name);

  constructor(
    private readonly deployments: DeploymentsService,
    private readonly records: AppRecordsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectQueue(QUEUE_NAMES.apps) private readonly queue: Queue,
  ) {
    super();
  }

  /** Nightly at 04:30, after the other sweeps. */
  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      APP_RECORDS_SWEEP_JOB,
      { pattern: '30 4 * * *' },
      { name: APP_RECORDS_SWEEP_JOB },
    );
  }

  async process(job: Job): Promise<void> {
    if (job.name === APP_RECORDS_SWEEP_JOB) {
      // Projects that ever had records changed (their data revision moved); OrngPages' own table, main login.
      const rows = (await this.dataSource.query(
        `SELECT id FROM projects WHERE "dataRevision" > 0`,
      )) as { id: string }[];
      const swept = await this.records.sweepExpired(rows.map((row) => row.id));
      this.logger.log(`app_records.sweep changes=${swept.changes} records=${swept.records}`);
      return;
    }
    if (job.name !== DATA_REFRESH_JOB) {
      return;
    }
    const { projectId } = job.data as { projectId: string };
    let outcome: Awaited<ReturnType<DeploymentsService['runDataRefresh']>>;
    try {
      outcome = await this.deployments.runDataRefresh(projectId);
    } catch (error) {
      // The last attempt: tell the owner (Products shows a banner until a refresh works).
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await this.dataSource.query(
          `UPDATE projects SET "dataRefreshFailedAt" = now() WHERE id = $1`,
          [projectId],
        );
      }
      throw error;
    }
    if (outcome === 'done') {
      await this.dataSource.query(
        `UPDATE projects SET "dataRefreshFailedAt" = NULL WHERE id = $1 AND "dataRefreshFailedAt" IS NOT NULL`,
        [projectId],
      );
    }
    if (outcome !== 'done') {
      this.logger.log(`data_refresh.${outcome} project=${projectId}`);
      // A different id from the pending one, which is still this running job until it finishes.
      await this.queue.add(
        DATA_REFRESH_JOB,
        { projectId },
        {
          jobId: `data-refresh-${projectId}-followup`,
          delay: RETRY_DELAY_MS,
          removeOnComplete: true,
          removeOnFail: true,
          attempts: 3,
        },
      );
    }
  }
}
