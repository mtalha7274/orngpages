import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { SiteScreenshotService } from '../../code/build/site-screenshots';
import { CodeStoreService } from '../../code/code-store.service';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { MCP_CLEANUP_JOB, McpCleanupService } from './mcp-cleanup.service';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import { McpTestAppRunner } from './mcp-test-app.runner';
import { ChangePictureRenderer } from './change-picture';
import {
  MCP_CHANGE_PICTURE_JOB,
  type McpChangePictureJob,
  MCP_SCREENSHOT_JOB,
  MCP_TEST_APP_JOB,
  type McpScreenshotJob,
  type McpScreenshotResult,
  type McpTestAppJob,
} from './screenshot-jobs';

/** Jobs that waited longer than this are dropped: the tool call that asked has given up. */
const MAX_AGE_MS = 30_000;

/** MF6.5: an app test the app polls for (`testId`) is kept longer before it's dropped as forgotten. */
const TEST_MAX_AGE_MS = 10 * 60_000;

/**
 * MCP-SERVER-PLAN 4.5: screenshots for `take_screenshot` (and the nightly cleanup), in the worker (the only image with Chromium). One at a time,
 * so outside apps can't crowd out our own visual checks.
 */
@Processor(QUEUE_NAMES.mcp, { concurrency: 1 })
export class McpScreenshotProcessor extends WorkerHost {
  private readonly logger = new Logger(McpScreenshotProcessor.name);

  constructor(
    private readonly code: CodeStoreService,
    private readonly screenshots: SiteScreenshotService,
    private readonly cleanup: McpCleanupService,
    private readonly tests?: McpTestAppRunner,
    private readonly pictures?: ChangePictureRenderer,
  ) {
    super();
  }

  async process(
    job: Job<McpScreenshotJob> | Job<McpTestAppJob> | Job<McpChangePictureJob>,
  ): Promise<McpScreenshotResult | ToolResult | null> {
    if (job.name === MCP_CLEANUP_JOB) {
      await this.cleanup.run();
      return null;
    }
    if (job.name === MCP_CHANGE_PICTURE_JOB) {
      // MF11.7: a card without a picture is fine; a failed render is only logged.
      await this.pictures?.run(job.data as McpChangePictureJob).catch((error: unknown) => {
        this.logger.warn(
          `mcp.change_picture.failed project=${(job.data as McpChangePictureJob).projectId} ${error instanceof Error ? error.message : String(error)}`,
        );
      });
      return null;
    }
    if (job.name === MCP_TEST_APP_JOB) {
      if (!this.tests || Date.now() - job.timestamp > TEST_MAX_AGE_MS) return null;
      return this.tests.run(job.data as McpTestAppJob);
    }
    return this.screenshot(job as Job<McpScreenshotJob>);
  }

  private async screenshot(job: Job<McpScreenshotJob>): Promise<McpScreenshotResult | null> {
    if (job.name !== MCP_SCREENSHOT_JOB) return null;
    if (Date.now() - job.timestamp > MAX_AGE_MS) {
      this.logger.warn(`mcp.screenshot.stale projectId=${job.data.projectId}`);
      return null;
    }
    const build = await this.code.buildCurrent(job.data.projectId, 'static');
    if (!build.ok) return { desktop: null, phone: null, reason: 'BUILD_FAILED' };
    if (build.pages[job.data.path] === undefined)
      return { desktop: null, phone: null, reason: 'NO_PAGE' };
    const shots = await this.screenshots.capture(build, job.data.path, {
      mobile: job.data.widths !== 'desktop',
    });
    if (!shots) return { desktop: null, phone: null, reason: 'NO_BROWSER' };
    return {
      desktop: job.data.widths === 'phone' ? null : Buffer.from(shots.desktop).toString('base64'),
      phone:
        shots.mobile && job.data.widths !== 'desktop'
          ? Buffer.from(shots.mobile).toString('base64')
          : null,
    };
  }
}
