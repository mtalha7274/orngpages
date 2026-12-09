import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import type { DataSource } from 'typeorm';
import { QUEUE_NAMES } from '../queue/queue-names';

export const DATA_REFRESH_JOB = 'data-refresh';
/** DYNAMIC-SITES-PLAN §5.4: changes within this window fold into one re-render. */
export const DATA_REFRESH_DELAY_MS = 15_000;

/**
 * DY2.4: called after every change to a site's live records. Bumps `projects.dataRevision` (what the live pages were
 * rendered from is compared with it) and queues one re-render. A change while that job runs is caught by the job
 * itself: it re-queues when the revision moved on under it.
 */
@Injectable()
export class DataRefreshScheduler {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectQueue(QUEUE_NAMES.apps) private readonly queue: Queue,
  ) {}

  async changed(projectId: string): Promise<number> {
    // SHARED-DATA-PLAN SD3: the pages of projects using this project's data show its records too.
    const [rows] = (await this.dataSource.query(
      `UPDATE projects SET "dataRevision" = "dataRevision" + 1
        WHERE id = $1 OR ("dataHomeId" = $1 AND "deletedAt" IS NULL)
        RETURNING id, "dataRevision"`,
      [projectId],
    )) as [{ id: string; dataRevision: number }[], number];
    for (const row of rows) {
      // eslint-disable-next-line no-await-in-loop -- the project and its few linked projects
      await this.schedule(row.id);
    }
    return rows.find((row) => row.id === projectId)?.dataRevision ?? 0;
  }

  async schedule(projectId: string, delay = DATA_REFRESH_DELAY_MS): Promise<void> {
    await this.queue.add(
      DATA_REFRESH_JOB,
      { projectId },
      {
        // One pending refresh per site; it's removed when done so the next change can queue another.
        jobId: `data-refresh-${projectId}`,
        delay,
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
      },
    );
  }
}
