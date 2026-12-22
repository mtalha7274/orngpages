import express from 'express';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENTITIES, ProjectBackendEntity } from '../../src/database/entities';
import { PreviewHostService } from '../../src/preview/preview-host.service';
import { bumpPreviewEpoch } from '../../src/preview/preview-token';
import { authedAgent, projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** The preview host's answer to an address that no longer works. */
function expired(response: request.Response): boolean {
  return response.status === 404 && response.text.includes('This preview has expired');
}

/**
 * TEAMS-PLAN TM1.2 (§9): a preview address ends when the project's preview epoch is bumped (someone removed from it,
 * or the project moved), not when it expires; the builder's next address works.
 */
describe('preview addresses end with the epoch (TEAMS-PLAN TM1.2)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  /** The api's front: preview hosts answered before any route, as `bootstrap/api.ts` mounts them. */
  let front: express.Express;

  beforeAll(async () => {
    testApp = await createTestApp();
    front = express();
    front.use(testApp.app.get(PreviewHostService).middleware());
    front.use(testApp.app.getHttpAdapter().getInstance());
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const open = (url: string) => request(front).get('/').set('Host', new URL(url).host);

  it('refuses the address from before a bump, and serves the new one', async () => {
    const owner = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: owner.id });
    const agent = authedAgent(testApp.app, owner);
    const previewUrl = async () =>
      (await agent.get(`/api/v1/projects/${project.id}/code/preview`).expect(200)).body
        .previewUrl as string;

    const before = await previewUrl();
    expect(expired(await open(before))).toBe(false);

    await bumpPreviewEpoch(dataSource, project.id);
    expect(expired(await open(before))).toBe(true);

    const after = await previewUrl();
    expect(after).not.toBe(before);
    expect(expired(await open(after))).toBe(false);
  });

  it('opens a sign-in email’s link on the way to the project’s Supabase (EXTERNAL-BACKEND-PLAN EB6.6)', async () => {
    const owner = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: owner.id });
    const { body } = await authedAgent(testApp.app, owner)
      .get(`/api/v1/projects/${project.id}/code/preview`)
      .expect(200);
    const { host } = new URL(body.previewUrl as string);
    const follow = () =>
      request(front)
        .get('/_auth/open?token=hash_of_token&type=signup&to=%2Faccount')
        .set('Host', host)
        .expect(303);
    expect((await follow()).headers.location).toBe(`http://${host}/`);

    const backends = dataSource.getRepository(ProjectBackendEntity);
    await backends.save(
      backends.create({ projectId: project.id, ref: 'abcdefghijklmnopqrst', name: 'Notes' }),
    );
    const { headers } = await follow();
    const to = new URL(headers.location!);
    expect(to.host).toBe('abcdefghijklmnopqrst.supabase.co');
    expect(to.searchParams.get('redirect_to')).toBe(`http://${host}/account`);
    expect(headers).toMatchObject({
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    });
  });
});
