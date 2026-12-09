import type { Client } from '@modelcontextprotocol/client';
import { LAYOUT_PATH } from '@repo/shared';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES } from '../../src/database/entities';
import { planFactory, projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const CARD_CSS = `.pool-card {
  padding: 1rem;
  border-radius: 12px;
  transition: transform 150ms ease;
}
.pool-card:hover {
  transform: scale(1.02);
}
@media (min-width: 768px) {
  .pool-card {
    padding: 2rem;
  }
}
`;

/**
 * MCP-FIRST-PLAN MF7.2: an outside AI may write plain CSS next to Tailwind (its own files, imported from a component
 * or from src/styles.css). The build and the check take it with no new warnings; loading from another site stays out.
 */
describe('plain CSS from an outside AI (MCP-FIRST-PLAN MF7.2)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const clients: Client[] = [];

  beforeAll(async () => {
    const previous = process.env.MCP_SERVER_ENABLED;
    process.env.MCP_SERVER_ENABLED = 'true';
    testApp = await createTestApp();
    if (previous === undefined) delete process.env.MCP_SERVER_ENABLED;
    else process.env.MCP_SERVER_ENABLED = previous;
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

  async function setup() {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: user.id });
    const { tokens } = await connect(testApp.app, user, { projectIds: [project.id] });
    const client = await mcpClient(testApp.app, tokens.access_token);
    clients.push(client);
    const read = async (path: string) => {
      const files = await callTool(client, 'read_files', { projectId: project.id, paths: [path] });
      return (files.body.files as { path: string; content: string; sha: string }[])[0]!;
    };
    return { project, client, read };
  }

  it('builds and checks clean with its own CSS files, imported from styles.css and from a component', async () => {
    const { project, client, read } = await setup();
    const before = await callTool(client, 'run_check', { projectId: project.id });
    const styles = await read('src/styles.css');
    const layout = await read(LAYOUT_PATH);
    expect(styles.content).toContain('@import "tailwindcss";');
    const saved = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Plain CSS next to Tailwind',
      changes: [
        {
          kind: 'write',
          path: 'src/styles/extra.css',
          content: ':root { --gap: 1.5rem; }\n.stack > * + * { margin-top: var(--gap); }\n',
          expectedSha: null,
        },
        { kind: 'write', path: 'src/components/card.css', content: CARD_CSS, expectedSha: null },
        {
          kind: 'edit',
          path: 'src/styles.css',
          oldText: '@import "tailwindcss";',
          newText: '@import "tailwindcss";\n@import "./styles/extra.css";',
          expectedSha: styles.sha,
        },
        {
          kind: 'write',
          path: LAYOUT_PATH,
          content: `import './components/card.css';\n${layout.content}`,
          expectedSha: layout.sha,
        },
      ],
    });
    expect(saved.isError).toBe(false);
    const after = await callTool(client, 'run_check', { projectId: project.id });
    expect(after.body).toMatchObject({ builds: true, diagnostics: [] });
    expect(after.body.problems).toEqual(before.body.problems);
    // The save's warnings are the check's, nothing about the CSS.
    expect(saved.body.warnings).toEqual([
      ...(before.body.problems as string[]),
      ...(before.body.warning ? [before.body.warning] : []),
    ]);
  });

  // A CSS file nothing imports isn't part of the site; once imported, the build gate refuses it.
  it.each([
    ['an @import', '@import url("https://fonts.example.com/font.css");\n.a { color: red; }\n'],
    ['a url()', '.hero { background-image: url("https://cdn.example.com/bg.jpg"); }\n'],
  ])('refuses CSS that loads from another site: %s', async (_name, css) => {
    const { project, client, read } = await setup();
    const layout = await read(LAYOUT_PATH);
    const refused = await callTool(client, 'apply_changes', {
      projectId: project.id,
      summary: 'Remote CSS',
      changes: [
        { kind: 'write', path: 'src/components/remote.css', content: css, expectedSha: null },
        {
          kind: 'write',
          path: LAYOUT_PATH,
          content: `import './components/remote.css';\n${layout.content}`,
          expectedSha: layout.sha,
        },
      ],
    });
    expect(refused.isError).toBe(true);
  });
});
