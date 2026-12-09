import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { MCP_CHANGE_PICTURE_JOB, type McpChangePictureJob } from '../worker/screenshot-jobs';

/** MF11.7: a stretch of work's picture waits this long after its last saved change. */
export const CHANGE_PICTURE_DELAY_MS = 60_000;
/** After a reply the work is over: the picture comes at once. */
export const CHANGE_PICTURE_REPLY_DELAY_MS = 2_000;

/**
 * MCP-FIRST-PLAN MF11.7: asks the worker for a card's picture. One job per app and project, pushed back by each new
 * change (BullMQ's debounce: the newest job replaces the waiting one), so a stretch is rendered once, after it ends.
 * Never fails the call.
 */
@Injectable()
export class ChangePictures {
  private readonly logger = new Logger(ChangePictures.name);

  constructor(@InjectQueue(QUEUE_NAMES.mcp) private readonly queue: Queue) {}

  async after(job: McpChangePictureJob, delayMs = CHANGE_PICTURE_DELAY_MS): Promise<void> {
    try {
      await this.queue.add(MCP_CHANGE_PICTURE_JOB, job, {
        delay: delayMs,
        deduplication: {
          id: `change-picture:${job.projectId}:${job.grantId}`,
          ttl: delayMs,
          extend: true,
          replace: true,
        },
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: { age: 3_600 },
      });
    } catch (error) {
      this.logger.warn(
        `mcp.change_picture.queue_failed project=${job.projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
