import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { type Queue, QueueEvents } from 'bullmq';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import { AppConfigService } from '../../config/app-config.service';
import { QUEUE_NAMES } from '../../queue/queue-names';
import {
  MCP_SCREENSHOT_JOB,
  MCP_TEST_APP_JOB,
  type McpScreenshotJob,
  type McpScreenshotResult,
  type McpTestAppJob,
} from '../worker/screenshot-jobs';

/** How long a tool call waits for its screenshot. */
const WAIT_MS = 30_000;

/** MF6.5: an app test's result is kept this long for the app to poll (`testId`). */
const TEST_KEEP_SECONDS = 15 * 60;

/** MF6.5: where an app test is: done (with the agent tool's result), still going, or gone. */
export type McpTestState =
  | { state: 'done'; result: ToolResult }
  | { state: 'running' }
  | { state: 'failed' }
  | { state: 'unknown' };

/** MCP-SERVER-PLAN 4.5: asks the worker for a screenshot and waits (as `PaymentsBridge` does for payments). */
@Injectable()
export class McpScreenshotBridge implements OnModuleDestroy {
  private events: QueueEvents | null = null;

  constructor(
    @InjectQueue(QUEUE_NAMES.mcp) private readonly queue: Queue,
    private readonly config: AppConfigService,
  ) {}

  private async ready(): Promise<QueueEvents> {
    this.events ??= new QueueEvents(QUEUE_NAMES.mcp, {
      connection: { url: this.config.get('redis').REDIS_URL },
    });
    await this.events.waitUntilReady();
    return this.events;
  }

  async capture(job: McpScreenshotJob): Promise<McpScreenshotResult | null> {
    const events = await this.ready();
    const queued = await this.queue.add(MCP_SCREENSHOT_JOB, job, {
      attempts: 1,
      removeOnComplete: { age: 60 },
      removeOnFail: { age: 3600 },
    });
    return (await queued.waitUntilFinished(events, WAIT_MS)) as McpScreenshotResult | null;
  }

  /**
   * MF6.5: queues an app test and waits up to `waitMs` for it. The test keeps going after that; `testState` finds it
   * by the returned id.
   */
  async startTest(job: McpTestAppJob, waitMs: number): Promise<{ testId: string } & McpTestState> {
    const events = await this.ready();
    const queued = await this.queue.add(MCP_TEST_APP_JOB, job, {
      attempts: 1,
      removeOnComplete: { age: TEST_KEEP_SECONDS },
      removeOnFail: { age: TEST_KEEP_SECONDS },
    });
    const testId = String(queued.id);
    try {
      const result = (await queued.waitUntilFinished(events, waitMs)) as ToolResult | null;
      return result ? { testId, state: 'done', result } : { testId, state: 'failed' };
    } catch (error) {
      // BullMQ says "timed out" when the wait is over; anything else is the job failing.
      const timedOut = error instanceof Error && /timed out/i.test(error.message);
      return { testId, state: timedOut ? 'running' : 'failed' };
    }
  }

  /** MF6.5: an app test by its id, only for the project and account it was started for. */
  async testState(
    testId: string,
    owner: { projectId: string; userId: string },
  ): Promise<McpTestState> {
    const job = await this.queue.getJob(testId);
    const data = job?.data as Partial<McpTestAppJob> | undefined;
    if (
      !job ||
      job.name !== MCP_TEST_APP_JOB ||
      data?.projectId !== owner.projectId ||
      data.userId !== owner.userId
    ) {
      return { state: 'unknown' };
    }
    const state = await job.getState();
    if (state === 'completed') {
      const result = job.returnvalue as ToolResult | null;
      return result ? { state: 'done', result } : { state: 'failed' };
    }
    if (state === 'failed') return { state: 'failed' };
    return { state: 'running' };
  }

  async onModuleDestroy(): Promise<void> {
    await this.events?.close();
  }
}
