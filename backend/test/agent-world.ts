import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { TokenService } from '../src/auth/token.service';
import {
  AgentRunEntity,
  ENTITIES,
  type ProjectEntity,
  type UserEntity,
} from '../src/database/entities';
import { QUEUE_NAMES } from '../src/queue/queue-names';
import { AgentClient, waitFor } from './agent-client';
import { projectFactory, sectionFactory, userFactory } from './factories';
import { closeResetStateConnection, resetState } from './integration/reset';
import { createTestApp, type TestApp } from './test-app';

interface World {
  user: UserEntity;
  project: ProjectEntity;
  client: AgentClient;
}

/** An app with the agent's worker in-process and a scripted model, for a file's integration tests. Call it inside
 * `describe`: it registers its own setup and cleanup. */
export function agentWorld(overrides: () => Parameters<typeof createTestApp>[0] = () => ({})) {
  const world = {
    testApp: undefined as unknown as TestApp,
    dataSource: undefined as unknown as DataSource,

    queue: (): Queue => world.testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.agent)),

    run: (id: string): Promise<AgentRunEntity | null> =>
      world.dataSource.getRepository(AgentRunEntity).findOne({ where: { id } }),

    status: (id: string, ...statuses: string[]): Promise<void> =>
      waitFor(async () => statuses.includes((await world.run(id))?.status ?? '')),

    /** The project as someone signed in sees it. */
    as: (userId: string, projectId: string): AgentClient =>
      new AgentClient(
        world.testApp.app.getHttpServer(),
        world.testApp.app.get(TokenService).signAccessToken({ sub: userId, sid: uuidv7() }),
        projectId,
      ),

    /** An owner (with credits) and their built site. */
    setUp: async (options: { creditsPack?: number } = {}): Promise<World> => {
      const { dataSource } = world;
      const user = await userFactory(dataSource)({
        creditsPack: options.creditsPack ?? 10_000_000,
      });
      const project = await projectFactory(dataSource)({
        userId: user.id,
        intakeCompletedAt: new Date(),
        firstBuildCompletedAt: new Date(),
      });
      const sections = ['navbar', 'hero', 'gallery', 'footer'] as const;
      for (const [order, type] of sections.entries()) {
        // eslint-disable-next-line no-await-in-loop -- in order
        await sectionFactory(dataSource)({ projectId: project.id, type, order });
      }
      return { user, project, client: world.as(user.id, project.id) };
    },
  };

  beforeAll(async () => {
    world.testApp = await createTestApp(overrides());
    world.dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await world.dataSource.initialize();
    await resetState(world.dataSource);
  });

  afterEach(async () => {
    // A run's title and compaction are written after it finishes: wait for them before truncating.
    const queue = world.queue();
    await queue.resume();
    await waitFor(
      async () => (await queue.getActiveCount()) === 0 && (await queue.getWaitingCount()) === 0,
    );
    world.testApp.models.clear();
    await resetState(world.dataSource);
  });

  afterAll(async () => {
    await world.dataSource.destroy();
    await world.testApp.close();
    await closeResetStateConnection();
  });

  return world;
}
