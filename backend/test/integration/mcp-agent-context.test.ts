import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CodeVersionSource } from '@repo/shared';
import { CodeStoreService } from '../../src/code/code-store.service';
import {
  AgentRunEntity,
  AgentSessionEntity,
  CodeVersionEntity,
  ENTITIES,
} from '../../src/database/entities';
import { projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/**
 * MCP-SERVER-PLAN MC-T5 (MC0.9): what our agent is told changed since its last run. The owner's edits as before; an
 * outside AI tool's edits too. Written before `ownerEditedSince` changed: the owner case must stay exactly as it was.
 */
describe("the agent hears about other people's edits (MCP-SERVER-PLAN MC-T5)", () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function projectWithRun() {
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: user.id });
    const session = await dataSource
      .getRepository(AgentSessionEntity)
      .save(
        dataSource
          .getRepository(AgentSessionEntity)
          .create({ projectId: project.id, userId: user.id }),
      );
    await dataSource.getRepository(AgentRunEntity).save(
      dataSource.getRepository(AgentRunEntity).create({
        id: uuidv7(),
        sessionId: session.id,
        projectId: project.id,
        userId: user.id,
        triggerMessageId: 'm',
        status: 'COMPLETED',
        promptVersion: 'test',
        startedAt: new Date(Date.now() - 120_000),
        finishedAt: new Date(Date.now() - 60_000),
      }),
    );
    const version = (source: CodeVersionSource, path: string, external: string | null = null) =>
      dataSource.getRepository(CodeVersionEntity).save(
        dataSource.getRepository(CodeVersionEntity).create({
          projectId: project.id,
          userId: user.id,
          source,
          externalClient: external,
          summary: 's',
          files: [{ path, before: 'a', after: 'b' }],
          contentVersion: 1,
        }),
      );
    return { project, session, version };
  }

  it("lists the owner's own edits since the agent's last run, not the agent's", async () => {
    const { project, session, version } = await projectWithRun();
    await version('OWNER', 'src/sections/Hero.tsx');
    await version('AI', 'src/sections/Footer.tsx');
    await version('OWNER', 'package.json');
    const store = testApp.app.get(CodeStoreService);
    expect(await store.ownerEditedSince(project.id, session.id)).toEqual(['src/sections/Hero.tsx']);
  });

  it("lists an outside AI tool's edits too (MC0.9)", async () => {
    const { project, session, version } = await projectWithRun();
    await version('EXTERNAL', 'src/sections/Faq.tsx', 'Claude Code');
    await version('OWNER', 'src/styles.css');
    const store = testApp.app.get(CodeStoreService);
    expect(await store.ownerEditedSince(project.id, session.id)).toEqual([
      'src/sections/Faq.tsx',
      'src/styles.css',
    ]);
  });
});
