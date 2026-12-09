import type { Client } from '@modelcontextprotocol/client';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EntitlementService } from '../../src/plans/entitlement.service';
import { ENTITIES } from '../../src/database/entities';
import { McpProcessingModule } from '../../src/mcp/worker/mcp-processing.module';
import { PublishProcessingModule } from '../../src/publishing/publish-processing.module';
import { projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { browserRan } from '../require-browser';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const code = (answer: Awaited<ReturnType<typeof callTool>>) =>
  (answer.body.error as { code?: string } | undefined)?.code;

async function withMcp<T>(start: () => Promise<T>): Promise<T> {
  const previous = process.env.MCP_SERVER_ENABLED;
  process.env.MCP_SERVER_ENABLED = 'true';
  try {
    return await start();
  } finally {
    if (previous === undefined) delete process.env.MCP_SERVER_ENABLED;
    else process.env.MCP_SERVER_ENABLED = previous;
  }
}

/** MCP-SERVER-PLAN MC8: the check, previews, screenshots (the worker's Chromium, in-process here) and publishing. */
describe('MCP check, preview, screenshot and publish (MCP-SERVER-PLAN MC8)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const clients: Client[] = [];

  beforeAll(async () => {
    testApp = await withMcp(() =>
      createTestApp({ imports: [McpProcessingModule, PublishProcessingModule] }),
    );
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)));
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function setup(app: TestApp = testApp, scopes?: string[]) {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    const project = await projectFactory(dataSource)({ userId: user.id });
    const { tokens } = await connect(app.app, user, {
      projectIds: [project.id],
      ...(scopes ? { scopes } : {}),
    });
    const client = await mcpClient(app.app, tokens.access_token);
    clients.push(client);
    return { user, project, client };
  }

  it('runs the full check and gives a preview link', async () => {
    const { project, client } = await setup();
    const checked = await callTool(client, 'run_check', { projectId: project.id });
    expect(checked.isError).toBe(false);
    expect(checked.body).toMatchObject({
      builds: true,
      diagnostics: [],
      pages: expect.arrayContaining(['/']),
    });
    const { preview } = (await callTool(client, 'get_project', { projectId: project.id })).body as {
      preview: { url: string; expiresAt: string };
    };
    expect(new URL(preview.url).hostname).toMatch(/^[a-z0-9]+(--|\.)preview\./);
    expect(Date.parse(preview.expiresAt)).toBeGreaterThan(Date.now());
  });

  it('takes phone and desktop screenshots in the worker', async () => {
    const { project, client } = await setup();
    const result = (await client.callTool({
      name: 'take_screenshot',
      arguments: { projectId: project.id, width: 'both' },
    })) as {
      isError?: boolean;
      content: { type: string; text?: string; data?: string; mimeType?: string }[];
    };
    // No Chromium: skipped locally with a warning, a failure in CI (BQ11.9's rule for browser tests).
    const noBrowser = result.isError && /aren't available/.test(result.content[0]?.text ?? '');
    if (!browserRan(noBrowser ? null : result, 'MCP take_screenshot')) return;
    expect(result.isError).toBeFalsy();
    const images = result.content.filter((part) => part.type === 'image');
    expect(images).toHaveLength(2);
    for (const image of images) {
      expect(image.mimeType).toBe('image/jpeg');
      expect(Buffer.from(image.data!, 'base64').subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    }
    const missing = await callTool(client, 'take_screenshot', {
      projectId: project.id,
      path: '/nope',
    });
    expect(code(missing)).toBe('NOT_FOUND');
  }, 90_000);

  it('publishes through the editor path and reports the status', async () => {
    const { project, client } = await setup();
    const unconfirmed = await callTool(client, 'publish_project', { projectId: project.id });
    expect(unconfirmed.isError).toBe(true);
    const published = await callTool(client, 'publish_project', {
      projectId: project.id,
      confirm: true,
    });
    expect(published.isError).toBe(false);
    expect(published.body.deploymentId).toEqual(expect.any(String));
    // MC11.7: it waits for the publish to finish (the publishing job runs in-process here).
    expect(published.body).toMatchObject({
      status: 'LIVE',
      liveUrl: expect.stringMatching(/^https:\/\//),
    });
    // MC11.1: the latest publish comes with get_project; another project never shows it.
    const status = await callTool(client, 'get_project', { projectId: project.id });
    expect(status.body).toMatchObject({
      publish: { latest: { deploymentId: published.body.deploymentId } },
    });
    const other = await setup();
    const theirs = await callTool(other.client, 'get_project', { projectId: other.project.id });
    expect((theirs.body.publish as { latest: unknown }).latest).toBeNull();
  });

  it("keeps the plan's live-project limit (Free beyond its one live project)", async () => {
    const limited = await withMcp(() =>
      createTestApp({
        overrides: [
          [
            EntitlementService,
            {
              currentPlan: () => Promise.resolve(null),
              canPublish: () => Promise.resolve({ allowed: false, graceEndsAt: null }),
            },
          ],
        ],
      }),
    );
    try {
      const { project, client } = await setup(limited);
      const refused = await callTool(client, 'publish_project', {
        projectId: project.id,
        confirm: true,
      });
      expect(code(refused)).toBe('PUBLISH_REFUSED');
      expect((refused.body.error as { message: string }).message).toContain(
        'Free keeps 1 project live',
      );
      await client.close();
    } finally {
      await limited.close();
    }
  });

  it('needs the publish permission', async () => {
    const { project, client } = await setup(testApp, ['projects:read', 'projects:write']);
    const refused = await client
      .callTool({ name: 'publish_project', arguments: { projectId: project.id, confirm: true } })
      .then((result) => (result as { isError?: boolean }).isError === true)
      .catch(() => true);
    expect(refused).toBe(true);
  });
});
