import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES, ProjectEntity, UserEntity } from '../../src/database/entities';
import { PROJECT_STORAGE_PURGE_JOB } from '../../src/publishing/project-jobs';
import { ProjectLifecycleService } from '../../src/publishing/project-lifecycle.service';
import { QUEUE_NAMES } from '../../src/queue/queue-names';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

function auth(req: request.Test, token: string) {
  return req.set('Authorization', `Bearer ${token}`);
}

/** DATA-DELETION-PLAN X3.1: deleting an account removes its sites' stored files too, not only the rows. */
describe('account deletion', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let queue: Queue;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.publishing));
    await resetState(dataSource);
  });

  afterEach(async () => {
    testApp.mail.clear();
    testApp.storage.clear();
    await queue.obliterate({ force: true });
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function siteWithFiles(token: string, name: string): Promise<string> {
    const server = testApp.app.getHttpServer();
    const created = await auth(request(server).post('/api/v1/projects'), token)
      .send({ name })
      .expect(201);
    const id = created.body.id as string;
    await testApp.storage.putObject(
      'assets',
      `assets/${id}/a1/original.jpg`,
      'photo',
      'image/jpeg',
    );
    await testApp.storage.putObject(
      'assets',
      `assets/${id}/_site/thumbnail-1.webp`,
      'x',
      'image/webp',
    );
    await testApp.storage.putObject('sites', `sites/${id}/d1/index.html`, '<html>', 'text/html');
    return id;
  }

  it('removes every site, live and already deleted, and then their files', async () => {
    const email = 'leaving@example.com';
    const { accessToken } = await signUpVerified(testApp, email);
    const server = testApp.app.getHttpServer();
    const live = await siteWithFiles(accessToken, 'Live Pools');
    const trashed = await siteWithFiles(accessToken, 'Old Pools');
    await auth(request(server).delete(`/api/v1/projects/${trashed}`), accessToken).expect(204);
    // Another owner's files must survive.
    const other = await signUpVerified(testApp, 'staying@example.com');
    const kept = await siteWithFiles(other.accessToken, 'Staying Pools');

    // Wrong password: nothing happens, nothing is queued.
    await auth(request(server).delete('/api/v1/me'), accessToken)
      .send({ password: 'not-my-password', confirm: 'DELETE' })
      .expect(403);
    expect(await queue.getDelayedCount()).toBe(0);

    await auth(request(server).delete('/api/v1/me'), accessToken)
      .send({ password: 'correcthorsebattery', confirm: 'DELETE' })
      .expect(204);

    expect(await dataSource.getRepository(UserEntity).countBy({ email })).toBe(0);
    expect(
      await dataSource
        .getRepository(ProjectEntity)
        .count({ where: [{ id: live }, { id: trashed }], withDeleted: true }),
    ).toBe(0);

    // A first pass and a late one, each for both sites.
    const jobs = (await queue.getDelayed()).filter((job) => job.name === PROJECT_STORAGE_PURGE_JOB);
    expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      expect((job.data as { projectIds: string[] }).projectIds.toSorted()).toEqual(
        [live, trashed].toSorted(),
      );
    }

    // The worker isn't part of the test app: run the job's work directly.
    await testApp.app.get(ProjectLifecycleService).runStoragePurge([live, trashed]);
    const left = testApp.storage.keys();
    expect(left.filter((key) => key.includes(live) || key.includes(trashed))).toEqual([]);
    expect(left.filter((key) => key.includes(kept))).toHaveLength(3);
  });

  it("never deletes a site's files while its row still exists", async () => {
    const { accessToken } = await signUpVerified(testApp, 'careful@example.com');
    const id = await siteWithFiles(accessToken, 'Careful Pools');
    await expect(testApp.app.get(ProjectLifecycleService).runStoragePurge([id])).rejects.toThrow(
      'rows_remain',
    );
    expect(testApp.storage.keys().filter((key) => key.includes(id))).toHaveLength(3);
  });
});
