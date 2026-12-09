import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import type { ToolResult } from '../../chat/tools/agent-tool.interface';
import type { SiteScreenshotService } from '../../code/build/site-screenshots';
import type { CodeStoreService } from '../../code/code-store.service';
import type { McpCleanupService } from './mcp-cleanup.service';
import { McpScreenshotProcessor } from './mcp-screenshot.processor';
import type { McpTestAppRunner } from './mcp-test-app.runner';
import {
  MCP_SCREENSHOT_JOB,
  MCP_TEST_APP_JOB,
  type McpScreenshotJob,
  type McpTestAppJob,
} from './screenshot-jobs';

function processor(build: object, shots: object | null) {
  return new McpScreenshotProcessor(
    { buildCurrent: () => Promise.resolve(build) } as unknown as CodeStoreService,
    { capture: () => Promise.resolve(shots) } as unknown as SiteScreenshotService,
    { run: () => Promise.resolve({}) } as unknown as McpCleanupService,
  );
}

const job = (data: Partial<McpScreenshotJob> = {}, age = 0) =>
  ({
    name: MCP_SCREENSHOT_JOB,
    timestamp: Date.now() - age,
    data: { projectId: 'p1', path: '/', widths: 'both', ...data },
  }) as Job<McpScreenshotJob>;

const built = { ok: true, pages: { '/': '<main></main>' } };
const shots = { desktop: new Uint8Array([0xff, 0xd8, 1]), mobile: new Uint8Array([0xff, 0xd8, 2]) };

describe('the screenshot job (MCP-SERVER-PLAN 4.5)', () => {
  it('returns the widths asked for as base64 JPEGs', async () => {
    expect(await processor(built, shots).process(job())).toEqual({
      desktop: '/9gB',
      phone: '/9gC',
    });
    expect(await processor(built, shots).process(job({ widths: 'phone' }))).toEqual({
      desktop: null,
      phone: '/9gC',
    });
    expect(await processor(built, shots).process(job({ widths: 'desktop' }))).toEqual({
      desktop: '/9gB',
      phone: null,
    });
  });

  it('says why when there is nothing to shoot, and drops jobs the caller gave up on', async () => {
    expect(await processor(built, shots).process(job({ path: '/nope' }))).toMatchObject({
      reason: 'NO_PAGE',
    });
    expect(await processor({ ok: false, pages: {} }, shots).process(job())).toMatchObject({
      reason: 'BUILD_FAILED',
    });
    expect(await processor(built, null).process(job())).toMatchObject({ reason: 'NO_BROWSER' });
    expect(await processor(built, shots).process(job({}, 60_000))).toBeNull();
  });
});

const testJob = (age = 0) =>
  ({
    name: MCP_TEST_APP_JOB,
    timestamp: Date.now() - age,
    data: { projectId: 'p1', userId: 'u1', grantId: 'g1', input: { journeys: [] } },
  }) as Job<McpTestAppJob>;

describe('the app test job (MCP-FIRST-PLAN MF6.5)', () => {
  it("runs our agent's verify_project for the app and answers with its result", async () => {
    const run = vi.fn<(job: McpTestAppJob) => Promise<ToolResult>>(async () => ({
      ok: true,
      verified: true,
    }));
    const withTests = new McpScreenshotProcessor(
      {} as CodeStoreService,
      {} as SiteScreenshotService,
      {} as McpCleanupService,
      { run } as unknown as McpTestAppRunner,
    );
    expect(await withTests.process(testJob())).toEqual({ ok: true, verified: true });
    expect(run).toHaveBeenCalledWith(testJob().data);
  });

  it('drops a test nobody polled for in 10 minutes, and does nothing without the runner', async () => {
    const run = vi.fn<(job: McpTestAppJob) => Promise<ToolResult>>();
    const withTests = new McpScreenshotProcessor(
      {} as CodeStoreService,
      {} as SiteScreenshotService,
      {} as McpCleanupService,
      { run } as unknown as McpTestAppRunner,
    );
    expect(await withTests.process(testJob(11 * 60_000))).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(await processor(built, shots).process(testJob())).toBeNull();
  });
});
