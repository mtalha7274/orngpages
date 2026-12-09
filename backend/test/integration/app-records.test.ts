import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { storeRecipeEdits } from '../../src/apps/recipes/store-recipe';
import { CodeStoreService } from '../../src/code/code-store.service';
import { ENTITIES, ProjectEntity, UserEntity } from '../../src/database/entities';
import { QUEUE_NAMES } from '../../src/queue/queue-names';
import { projectFactory, sectionFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

/**
 * DYNAMIC-SITES-PLAN DY2.5/DY2.6: the owner's records over HTTP. The `apps` flag gates everything; values are checked
 * against the site's schema; every write queues a data refresh; Undo puts back only what a change touched; another
 * owner gets 404 everywhere (the IDOR table has these routes too).
 */
function authed(req: request.Test, bearer: string): request.Test {
  return req.set('Authorization', `Bearer ${bearer}`);
}

describe('app records owner routes (DY2.5, DY2.6)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let token: string;
  let intruder: string;
  let userId: string;
  let projectId: string;
  let base: string;
  let previousRuntimeFlag: string | undefined;

  const server = () => testApp.app.getHttpServer();

  beforeAll(async () => {
    previousRuntimeFlag = process.env.INTERACTIVE_APPS_ENABLED;
    process.env.INTERACTIVE_APPS_ENABLED = 'true';
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);

    token = (await signUpVerified(testApp, 'store-owner@example.com')).accessToken;
    intruder = (await signUpVerified(testApp, 'store-intruder@example.com')).accessToken;
    userId = (
      await dataSource
        .getRepository(UserEntity)
        .findOneByOrFail({ email: 'store-owner@example.com' })
    ).id;
    const project = await projectFactory(dataSource)({ userId });
    projectId = project.id;
    base = `/api/v1/projects/${projectId}/app`;
    for (const [order, type] of (['navbar', 'hero', 'footer'] as const).entries()) {
      // eslint-disable-next-line no-await-in-loop -- order matters
      await sectionFactory(dataSource)({ projectId, type, order });
    }
    const store = testApp.app.get(CodeStoreService);
    await store.ensureCode(projectId);
    const { edits } = await storeRecipeEdits(await store.readFiles(projectId));
    const result = await store.applyEdits(projectId, userId, edits, {
      source: 'AI',
      summary: 'Added a shop',
    });
    if (!result.ok) {
      throw new Error('adding the shop failed');
    }
  }, 120_000);

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (previousRuntimeFlag === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previousRuntimeFlag;
  });

  it('is on for every account', async () => {
    // CLONE-IMPORT-PLAN AF0.1: app features have no per-account switch.
    const overview = await authed(request(server()).get(base), token).expect(200);
    expect(overview.body.hasApp).toBe(true);
    expect(
      overview.body.collections.map((collection: { name: string }) => collection.name),
      // A store's orders are a Database table too (PROTOTYPE-QUALITY-PLAN PQ7.3).
    ).toEqual(['categories', 'products', 'variants', 'orders']);
    expect(overview.body.accessReport).toContain('Anyone can see');
  });

  it('adds, checks, changes, removes and undoes records', async () => {
    const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.apps));
    await queue.obliterate({ force: true });

    const category = await authed(request(server()).post(`${base}/records/categories`), token)
      .send({ records: [{ name: 'Rings' }] })
      .expect(201);
    const ringsId = category.body.records[0].id as string;
    expect(category.body.records[0].slug).toBe('rings');

    // Problems come back per record and nothing is written.
    const invalid = await authed(request(server()).post(`${base}/records/products`), token)
      .send({
        records: [
          { name: 'Ok', price: 100 },
          { name: 'Bad', price: 12.5, colour: 'red' },
        ],
      })
      .expect(422);
    expect(
      invalid.body.error.details.problems.map(
        (problem: { index: number; field: string }) => `${problem.index}:${problem.field}`,
      ),
    ).toEqual(['1:colour', '1:price']);
    await authed(request(server()).post(`${base}/records/products`), token)
      .send({
        records: [{ name: 'Ring', price: 100, category: '00000000-0000-7000-8000-000000000999' }],
      })
      .expect(422);

    const created = await authed(request(server()).post(`${base}/records/products`), token)
      .send({
        records: [
          { name: 'Silver ring', price: 1200, stock: 5, category: ringsId, cost: 300 },
          { name: 'Silver ring', price: 1500 },
        ],
      })
      .expect(201);
    const [ring, ring2] = created.body.records as {
      id: string;
      slug: string;
      active: boolean;
      stock: number;
    }[];
    expect([ring!.slug, ring2!.slug]).toEqual(['silver-ring', 'silver-ring-2']);
    expect(ring!.active).toBe(true);
    expect(ring!.stock).toBe(5);

    const project = () =>
      dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: projectId });
    // Two writes went through (the refused ones change nothing).
    expect((await project()).dataRevision).toBe(2);
    expect(await queue.getJob(`data-refresh-${projectId}`)).toBeDefined();

    // A price change, then stock taken by an order; undoing the price change leaves stock alone.
    const priced = await authed(request(server()).patch(`${base}/records/products`), token)
      .send({ changes: [{ id: ring!.id, values: { price: 999 } }] })
      .expect(200);
    await dataSource.query(`UPDATE app_records SET stock = 2 WHERE id = $1`, [ring!.id]);
    await authed(
      request(server()).post(`${base}/changes/${priced.body.changeSetId}/revert`),
      token,
    ).expect(200);
    const list = await authed(
      request(server()).get(`${base}/records/products?search=silver`),
      token,
    ).expect(200);
    expect(list.body.total).toBe(2);
    const after = list.body.records.find((record: { id: string }) => record.id === ring!.id);
    expect(after.price).toBe(1200);
    expect(after.stock).toBe(2);
    expect(after.cost).toBe(300);

    // Remove, then undo brings it back with its slug.
    const removed = await authed(request(server()).post(`${base}/records/products/delete`), token)
      .send({ ids: [ring2!.id] })
      .expect(200);
    expect(
      (await authed(request(server()).get(`${base}/records/products`), token).expect(200)).body
        .total,
    ).toBe(1);
    await authed(
      request(server()).post(`${base}/changes/${removed.body.changeSetId}/revert`),
      token,
    ).expect(200);
    const back = await authed(request(server()).get(`${base}/records/products`), token).expect(200);
    expect(back.body.records.map((record: { slug: string }) => record.slug).toSorted()).toEqual([
      'silver-ring',
      'silver-ring-2',
    ]);
    const changes = await authed(request(server()).get(`${base}/changes`), token).expect(200);
    expect(changes.body[0].summary).toBe('Brought back 1 product');
  });

  it('gives another owner 404 on every route', async () => {
    const overview = await authed(request(server()).get(base), intruder).expect(404);
    expect(overview.body.error.code).toBeDefined();
    await authed(request(server()).get(`${base}/records/products`), intruder).expect(404);
    await authed(request(server()).post(`${base}/records/products`), intruder)
      .send({ records: [{ name: 'X', price: 1 }] })
      .expect(404);
    await authed(request(server()).get(`${base}/changes`), intruder).expect(404);
  });
  it('counts, filters and paginates products before returning rows', async () => {
    await authed(request(server()).post(`${base}/records/products`), token)
      .send({
        records: Array.from({ length: 12 }, (_, index) => ({
          name: `Pagination item ${String(index).padStart(2, '0')}`,
          price: 100,
          active: index % 2 === 0,
          stock: index % 3 === 0 ? 0 : 20,
        })),
      })
      .expect(201);
    const page = await authed(
      request(server())
        .get(`${base}/records/products`)
        .query({ search: 'Pagination item', limit: 5, offset: 5 }),
      token,
    ).expect(200);
    expect(page.body.total).toBe(12);
    expect(page.body.records.map((row: { name: string }) => row.name)).toEqual([
      'Pagination item 05',
      'Pagination item 06',
      'Pagination item 07',
      'Pagination item 08',
      'Pagination item 09',
    ]);
    const hidden = await authed(
      request(server())
        .get(`${base}/records/products`)
        .query({ search: 'Pagination item', filter: 'hidden', limit: 2, offset: 2 }),
      token,
    ).expect(200);
    expect(hidden.body.total).toBe(6);
    expect(hidden.body.records.map((row: { name: string }) => row.name)).toEqual([
      'Pagination item 05',
      'Pagination item 07',
    ]);
    const soldOut = await authed(
      request(server())
        .get(`${base}/records/products`)
        .query({ search: 'Pagination item', filter: 'out', limit: 2, offset: 2 }),
      token,
    ).expect(200);
    expect(soldOut.body.total).toBe(4);
    expect(soldOut.body.records.map((row: { name: string }) => row.name)).toEqual([
      'Pagination item 06',
      'Pagination item 09',
    ]);
    await authed(
      request(server()).get(`${base}/records/categories`).query({ filter: 'out' }),
      token,
    ).expect(422);
  });
  it('emits durable owner changes and enforces app uniqueness on create, delete and undo', async () => {
    const store = testApp.app.get(CodeStoreService);
    const files = await store.readFiles(projectId);
    const schema = JSON.parse(files.get('app/schema.json')!) as {
      collections: Record<string, unknown>;
    };
    schema.collections.tasks = {
      label: 'Tasks',
      kind: 'user-data',
      fields: {
        ownerId: { type: 'text', required: true },
        title: { type: 'text', required: true },
      },
      unique: [['ownerId', 'title']],
      rules: {
        list: 'ownerId == auth.id',
        view: 'ownerId == auth.id',
        create: 'signedIn && data.ownerId == auth.id',
      },
    };
    const built = await store.applyEdits(
      projectId,
      userId,
      [
        { kind: 'write', path: 'app/schema.json', content: JSON.stringify(schema) },
        {
          kind: 'write',
          path: 'app/auth.json',
          content: JSON.stringify({ version: 1, signup: 'closed', roles: ['member', 'staff'] }),
        },
      ],
      { source: 'OWNER', summary: 'Configure private tasks' },
    );
    if (!built.ok) throw new Error(`App configuration did not build: ${JSON.stringify(built)}`);
    const created = await authed(request(server()).post(`${base}/records/tasks`), token)
      .send({ records: [{ ownerId: 'visitor-a', title: 'Owner-managed task' }] })
      .expect(201);
    const id = created.body.records[0].id as string;
    const events = () =>
      dataSource.query<{ value: { operation: string; row: { id: string } } }[]>(
        `SELECT value FROM app_runtime_state WHERE "projectId"=$1 AND env='live' AND kind='event' AND value->>'collection'='tasks' ORDER BY key`,
        [projectId],
      );
    expect((await events()).map((e) => e.value.operation)).toEqual(['create']);
    expect((await events())[0]!.value.row.id).toBe(id);
    await authed(request(server()).post(`${base}/records/tasks`), token)
      .send({ records: [{ ownerId: 'visitor-a', title: 'Owner-managed task' }] })
      .expect(422);
    expect(await events()).toHaveLength(1);
    const removed = await authed(request(server()).post(`${base}/records/tasks/delete`), token)
      .send({ ids: [id] })
      .expect(200);
    await authed(
      request(server()).post(`${base}/changes/${removed.body.changeSetId}/revert`),
      token,
    ).expect(200);
    expect((await events()).map((e) => e.value.operation)).toEqual(['create', 'delete', 'update']);
    const account = await authed(request(server()).post(`${base}/users`), token)
      .send({ email: 'portal-customer@example.com' })
      .expect(201);
    expect(account.body.role).toBe('member');
    await authed(request(server()).post(`${base}/users`), token)
      .send({ email: 'portal-customer@example.com' })
      .expect(409);
    await authed(request(server()).post(`${base}/users`), intruder)
      .send({ email: 'intruder-provisioned@example.com' })
      .expect(404);
    await authed(request(server()).patch(`${base}/users/${account.body.id}`), token)
      .send({ role: 'owner' })
      .expect(400);
    await authed(request(server()).patch(`${base}/users/${account.body.id}`), token)
      .send({ role: 'staff' })
      .expect(200);
    const accounts = await authed(request(server()).get(`${base}/users`), token).expect(200);
    expect(accounts.body).toEqual([
      expect.objectContaining({ id: account.body.id, role: 'staff' }),
    ]);
  });
});
