import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ENTITIES } from '../../src/database/entities';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

function auth(req: request.Test, token: string) {
  return req.set('Authorization', `Bearer ${token}`);
}

/**
 * B14.1.2: every route nested under `projects/:projectId` must 404 — never 403, never leak data — for a
 * token that isn't the project's owner. This is a hand-maintained table rather than true route-metadata
 * introspection (Nest doesn't expose enough at runtime to distinguish "needs :projectId ownership" from
 * "any other param" without also hand-annotating every controller), but it's exhaustive over every
 * `@UseGuards(ProjectAccessGuard)` controller as of B14 (plus AGENT-PLAN A7.4's chats/runs): `projects`, `assets`, `agent`, `domains`,
 * `change-sets`, `page`, `project-memory`, `publishing`. Add a new project-scoped GET route
 * here when you add one. A deployment (`GET /deployments/:id`) is a special case — no `:projectId` in
 * its path at all — and is covered by its own dedicated test below.
 */
const PROJECT_SCOPED_GET_ROUTES = [
  '/projects/:projectId',
  '/projects/:projectId/slug-availability?slug=intruder-probe',
  '/projects/:projectId/assets',
  '/projects/:projectId/assets/stock-photos?query=chairs',
  '/projects/:projectId/sessions',
  '/projects/:projectId/sessions/00000000-0000-7000-8000-000000000000/messages',
  '/projects/:projectId/sessions/00000000-0000-7000-8000-000000000000/stream',
  '/projects/:projectId/runs/active',
  '/projects/:projectId/domain',
  '/projects/:projectId/change-sets',
  '/projects/:projectId/page',
  '/projects/:projectId/memory',
  '/projects/:projectId/publish-readiness',
  // DYNAMIC-SITES-PLAN DY2.5: the owner's records.
  '/projects/:projectId/app',
  '/projects/:projectId/app/records/products',
  '/projects/:projectId/app/changes',
  // DY3.9–3.10: the store's settings and orders.
  '/projects/:projectId/app/store',
  '/projects/:projectId/app/store/orders',
  '/projects/:projectId/app/store/orders.csv',
  '/projects/:projectId/app/store/orders/00000000-0000-7000-8000-000000000000',
  // APP-INTENT-PLAN AD14: Cloud → Secrets.
  '/projects/:projectId/app/secrets',
  // EXTERNAL-BACKEND-PLAN EB2.4: the Supabase page.
  '/projects/:projectId/backend',
  '/projects/:projectId/backend/changes',
  '/projects/:projectId/backend/overview',
];

describe('IDOR: cross-user access to project-scoped routes (B14.1.2)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let ownerToken: string;
  let intruderToken: string;
  let projectId: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);

    const server = testApp.app.getHttpServer();
    ownerToken = (await signUpVerified(testApp, 'idor-owner@example.com')).accessToken;
    intruderToken = (await signUpVerified(testApp, 'idor-intruder@example.com')).accessToken;

    const project = await auth(request(server).post('/api/v1/projects'), ownerToken)
      .send({ name: 'Private Site' })
      .expect(201);
    projectId = project.body.id as string;
  });

  afterEach(() => {
    testApp.mail.clear();
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it.each(PROJECT_SCOPED_GET_ROUTES)(
    'GET %s 404s for another user, never 403',
    async (template) => {
      const path = template.replace(':projectId', projectId);
      const server = testApp.app.getHttpServer();
      const response = await auth(request(server).get(`/api/v1${path}`), intruderToken);
      expect(response.status).toBe(404);
    },
  );

  // `contacts` came back as Leads (CAPABILITIES-PLAN), so it's no longer on this list.
  it.each(['home', 'engagement', 'deployments'])(
    'the removed %s endpoint is unavailable to the owner',
    async (path) => {
      const response = await auth(
        request(testApp.app.getHttpServer()).get(`/api/v1/projects/${projectId}/${path}`),
        ownerToken,
      );
      expect(response.status).toBe(404);
    },
  );

  it('a deployment 404s for another user even without :projectId in its own path', async () => {
    const server = testApp.app.getHttpServer();
    // No deployment exists yet, so any id 404s regardless of owner — this exercises the *shape* of the
    // check (DeploymentsService.loadOwned scopes by userId) rather than a specific deployment being someone
    // else's.
    const response = await auth(
      request(server).get('/api/v1/deployments/00000000-0000-7000-8000-000000000000'),
      intruderToken,
    );
    expect(response.status).toBe(404);
  });

  it('404s every agent write route for another user (AGENT-PLAN A7.4)', async () => {
    const server = testApp.app.getHttpServer();
    const run = '00000000-0000-7000-8000-000000000000';
    const writes: [method: 'post' | 'patch' | 'put' | 'delete', path: string, body?: object][] = [
      ['post', `/projects/${projectId}/sessions`, {}],
      ['patch', `/projects/${projectId}/sessions/${run}`, { title: 'mine now' }],
      [
        'post',
        `/projects/${projectId}/sessions/${run}/messages`,
        {
          message: { id: 'intruder-1', text: 'hello' },
          idempotencyKey: 'intruder-key',
          clientTimezone: 'UTC',
        },
      ],
      ['post', `/projects/${projectId}/runs/${run}/abort`],
      ['delete', `/projects/${projectId}/runs/${run}`],
      ['post', `/projects/${projectId}/runs/${run}/approvals`, { toolCallId: 'x', approved: true }],
      // DY3.9–3.10: store settings and order status changes.
      ['post', `/projects/${projectId}/app/store/orders/${run}/status`, { status: 'CANCELLED' }],
      // BUILD-DEPTH-PLAN BD2.3: Remove samples.
      ['post', `/projects/${projectId}/app/records/products/remove-samples`],
      ['put', `/projects/${projectId}/app/store/settings`, {}],
      // DY4.3: card payments (connect, webhook secret, remove).
      ['put', `/projects/${projectId}/app/store/card`, { key: 'rk_test_0123456789abcdef' }], // gitleaks:allow (a made-up test value)
      [
        'put',
        `/projects/${projectId}/app/store/card/webhook-secret`,
        { secret: 'whsec_0123456789abcdef' }, // gitleaks:allow (a made-up test value)
      ],
      ['delete', `/projects/${projectId}/app/store/card`],
      // APP-INTENT-PLAN AD10: the chat's details form (save and skip).
      [
        'post',
        `/projects/${projectId}/details`,
        {
          title: 'Your details',
          fields: [{ key: 'phone', label: 'Phone', type: 'phone' }],
          values: { phone: '+1 555 010 0100' },
        },
      ],
      ['post', `/projects/${projectId}/sessions/${run}/details/details-x/skip`],
      // AD16: the project's own secrets.
      ['put', `/projects/${projectId}/app/secrets/INTRUDER_KEY`, { value: 'x' }],
      ['delete', `/projects/${projectId}/app/secrets/INTRUDER_KEY`],
    ];
    for (const [method, path, body] of writes) {
      // eslint-disable-next-line no-await-in-loop -- sequential by design, one route at a time
      const response = await auth(request(server)[method](`/api/v1${path}`), intruderToken).send(
        body,
      );
      expect(response.status, `${method.toUpperCase()} ${path}`).toBe(404);
    }
  });

  it('confirms the owner themselves is NOT blocked by the same routes (sanity check on the table above)', async () => {
    const server = testApp.app.getHttpServer();
    const response = await auth(request(server).get(`/api/v1/projects/${projectId}`), ownerToken);
    expect(response.status).toBe(200);
    const chats = await auth(
      request(server).get(`/api/v1/projects/${projectId}/sessions`),
      ownerToken,
    );
    expect(chats.status).toBe(200);
  });
});
