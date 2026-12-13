import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import {
  AssetEntity,
  DeploymentEntity,
  ENTITIES,
  ProjectEntity,
} from '../../src/database/entities';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const VALID_INTAKE_PATCH_1 = { businessName: 'Crystal Clear Pools', businessType: 'pool-spa' };
const VALID_INTAKE_PATCH_2 = {
  targetCustomers: ['homeowners'],
  vibe: ['trustworthy'],
  brandColors: 'none',
  services: ['weekly cleaning', 'repairs'],
  contact: { phone: '+15125550142', email: 'hello@example.com' },
  goals: ['calls'],
};

function auth(req: request.Test, token: string) {
  return req.set('Authorization', `Bearer ${token}`);
}

describe('projects', () => {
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
    // Defends against leftover Redis state (e.g. throttle counters) from a previous test file.
    await resetState(dataSource);
  });

  afterEach(async () => {
    testApp.mail.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function signUp(email: string): Promise<{ accessToken: string }> {
    const { accessToken } = await signUpVerified(testApp, email);
    return { accessToken };
  }

  it('sets and clears the browser tab icon with an image of its own project (site icon)', async () => {
    const { accessToken } = await signUp('icon@example.com');
    const server = testApp.app.getHttpServer();
    const created = await auth(request(server).post('/api/v1/projects'), accessToken)
      .send({ name: 'Pool Pros' })
      .expect(201);
    const projectId = created.body.id as string;
    const image = (overrides: Partial<AssetEntity>) =>
      dataSource.getRepository(AssetEntity).save(
        dataSource.getRepository(AssetEntity).create({
          projectId,
          kind: 'LOGO',
          status: 'READY',
          url: 'https://assets.example.com/icon.png',
          mimeType: 'image/png',
          width: 512,
          height: 512,
          ...overrides,
        } as Partial<AssetEntity>),
      );
    const icon = await image({});
    const path = `/api/v1/projects/${projectId}/site-icon`;

    expect((await auth(request(server).get(path), accessToken).expect(200)).body).toEqual({
      icon: null,
      usesLogo: false,
    });
    const set = await auth(request(server).put(path), accessToken)
      .send({ assetId: icon.id })
      .expect(200);
    expect(set.body.icon).toEqual({ assetId: icon.id, url: 'https://assets.example.com/icon.png' });
    const saved = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: projectId });
    expect(saved.siteSettings.favicon).toEqual({ assetId: icon.id });

    // An image still processing, or one from another project, is refused.
    const pending = await image({ status: 'PENDING' });
    await auth(request(server).put(path), accessToken).send({ assetId: pending.id }).expect(400);

    await auth(request(server).put(path), accessToken).send({ assetId: null }).expect(200);
    const cleared = await dataSource
      .getRepository(ProjectEntity)
      .findOneByOrFail({ id: projectId });
    expect(cleared.siteSettings.favicon).toBeUndefined();

    // A live site takes the new icon at once (2026-12-13): its live version's settings, then a re-render.
    const live = await dataSource.getRepository(DeploymentEntity).save(
      dataSource.getRepository(DeploymentEntity).create({
        id: randomUUID(),
        projectId,
        status: 'LIVE',
        contentVersion: 1,
        triggeredBy: 'OWNER',
        liveAt: new Date(),
        snapshot: {
          theme: saved.theme,
          siteSettings: { ...saved.siteSettings, favicon: undefined },
          seo: saved.seo,
          sections: [],
          assets: {},
          schemaVersion: 1,
        },
      } as Partial<DeploymentEntity>),
    );
    await dataSource
      .getRepository(ProjectEntity)
      .update(projectId, { status: 'PUBLISHED', activeDeploymentId: live.id });
    await auth(request(server).put(path), accessToken).send({ assetId: icon.id }).expect(200);
    const updated = await dataSource
      .getRepository(DeploymentEntity)
      .findOneByOrFail({ id: live.id });
    expect(updated.snapshot.siteSettings.favicon).toEqual({ assetId: icon.id });
    expect(updated.snapshot.assets[icon.id]?.url).toBe('https://assets.example.com/icon.png');
    await auth(request(server).put(path), accessToken).send({ assetId: null }).expect(200);
    const removed = await dataSource
      .getRepository(DeploymentEntity)
      .findOneByOrFail({ id: live.id });
    expect(removed.snapshot.siteSettings.favicon).toBeUndefined();

    // Someone else can't read or set it.
    const { accessToken: other } = await signUp('other@example.com');
    await auth(request(server).put(path), other).send({ assetId: null }).expect(404);
  });

  it('creates a project, autosaves intake partially, and completes it', async () => {
    const { accessToken } = await signUp('owner@example.com');
    const server = testApp.app.getHttpServer();

    const created = await auth(request(server).post('/api/v1/projects'), accessToken)
      .send({ name: 'Crystal Clear Pools' })
      .expect(201);
    expect(created.body.status).toBe('DRAFT');
    expect(created.body.intakeCompletedAt).toBeNull();
    const projectId = created.body.id as string;

    // Incomplete: rejected.
    await auth(
      request(server).post(`/api/v1/projects/${projectId}/intake/complete`),
      accessToken,
    ).expect(422);

    // Partial saves merge rather than clobber.
    await auth(request(server).patch(`/api/v1/projects/${projectId}/intake`), accessToken)
      .send(VALID_INTAKE_PATCH_1)
      .expect(200);
    const afterSecondPatch = await auth(
      request(server).patch(`/api/v1/projects/${projectId}/intake`),
      accessToken,
    )
      .send(VALID_INTAKE_PATCH_2)
      .expect(200);
    expect(afterSecondPatch.body.intakeAnswers.businessName).toBe('Crystal Clear Pools');
    expect(afterSecondPatch.body.intakeAnswers.services).toEqual(['weekly cleaning', 'repairs']);

    const completed = await auth(
      request(server).post(`/api/v1/projects/${projectId}/intake/complete`),
      accessToken,
    ).expect(201);
    expect(completed.body).toEqual({ ok: true });

    // Idempotent: a second call changes nothing (and, since O30, never starts AI drafts).
    await auth(
      request(server).post(`/api/v1/projects/${projectId}/intake/complete`),
      accessToken,
    ).expect(201);

    const project = await auth(
      request(server).get(`/api/v1/projects/${projectId}`),
      accessToken,
    ).expect(200);
    expect(project.body.intakeCompletedAt).not.toBeNull();
  });

  it('enforces the per-user project limit', async () => {
    const { accessToken } = await signUp('limited@example.com');
    const server = testApp.app.getHttpServer();
    // MAX_PROJECTS_PER_USER defaults to 5.
    for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
      // eslint-disable-next-line no-await-in-loop -- each creation counts toward the limit the next checks
      await auth(request(server).post('/api/v1/projects'), accessToken).send({ name }).expect(201);
    }
    const sixth = await auth(request(server).post('/api/v1/projects'), accessToken).send({
      name: 'Six',
    });
    expect(sixth.status).toBe(409);
    expect(sixth.body.error.code).toBe('PROJECT_LIMIT_REACHED');
  });

  it('resolves slug collisions with a numeric suffix and rejects reserved words', async () => {
    const { accessToken } = await signUp('slugs@example.com');
    const server = testApp.app.getHttpServer();
    const first = await auth(request(server).post('/api/v1/projects'), accessToken)
      .send({ name: 'Acme Co' })
      .expect(201);
    const second = await auth(request(server).post('/api/v1/projects'), accessToken)
      .send({ name: 'Acme Co' })
      .expect(201);
    expect(first.body.slug).toBe('acme-co');
    expect(second.body.slug).toBe('acme-co-2');

    const reserved = await auth(
      request(server).patch(`/api/v1/projects/${first.body.id}/slug`),
      accessToken,
    ).send({
      slug: 'admin',
    });
    expect(reserved.status).toBe(409);
    expect(reserved.body.error.code).toBe('SLUG_TAKEN');
  });

  it("404s when accessing another owner's project, or a project that doesn't exist", async () => {
    const owner = await signUp('owner2@example.com');
    const intruder = await signUp('intruder@example.com');
    const server = testApp.app.getHttpServer();

    const project = await auth(request(server).post('/api/v1/projects'), owner.accessToken)
      .send({ name: 'Private Site' })
      .expect(201);

    const asIntruder = await auth(
      request(server).get(`/api/v1/projects/${project.body.id}`),
      intruder.accessToken,
    );
    expect(asIntruder.status).toBe(404);

    const notFound = await auth(
      request(server).get('/api/v1/projects/00000000-0000-7000-8000-000000000000'),
      owner.accessToken,
    );
    expect(notFound.status).toBe(404);
  });
});
