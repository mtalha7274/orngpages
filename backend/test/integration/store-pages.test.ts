import express from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppRecordsService } from '../../src/apps/app-records.service';
import { storeRecipeEdits } from '../../src/apps/recipes/store-recipe';
import { CodeStoreService } from '../../src/code/code-store.service';
import { applyHttpHardening } from '../../src/common/http-hardening';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES, ProjectEntity } from '../../src/database/entities';
import { DeploymentsService } from '../../src/publishing/deployments.service';
import { sitesTestModule } from '../sites-app';
import { StorageService } from '../../src/storage/storage.service';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/**
 * DYNAMIC-SITES-PLAN DY2.1–DY2.4 end to end: the store recipe, records added by the owner, published product pages
 * served by a real `sites` instance (with the App API mounted, as in development), and a data refresh after a price
 * change and a hidden product, without a publish.
 */
describe('store pages (DY2.1–DY2.4)', () => {
  let testApp: TestApp;
  let site: NestExpressApplication;
  let dataSource: DataSource;
  let records: AppRecordsService;
  let deployments: DeploymentsService;
  let project: ProjectEntity;
  let host: string;
  let ringId: string;
  let necklaceId: string;

  const get = (path: string) => request(site.getHttpServer()).get(path).set('Host', host);

  beforeAll(async () => {
    testApp = await createTestApp();
    const moduleRef = await Test.createTestingModule({
      imports: [await sitesTestModule({ withAppApi: true })],
    })
      .overrideProvider(StorageService)
      .useValue(testApp.storage)
      .compile();
    site = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    site.use(express.json({ limit: '32kb' }));
    applyHttpHardening(site, { ownCsp: true });
    await site.init();

    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    const code = testApp.app.get(CodeStoreService);
    records = testApp.app.get(AppRecordsService);
    deployments = testApp.app.get(DeploymentsService);

    const user = await userFactory(dataSource)();
    project = await projectFactory(dataSource)({ userId: user.id });
    for (const [order, type] of (['navbar', 'hero', 'contact-form', 'footer'] as const).entries()) {
      await sectionFactory(dataSource)({ projectId: project.id, type, order }); // eslint-disable-line no-await-in-loop
    }
    await code.ensureCode(project.id);
    const { edits } = await storeRecipeEdits(await code.readFiles(project.id));
    const added = await code.applyEdits(project.id, user.id, edits, {
      source: 'AI',
      summary: 'shop',
    });
    if (!added.ok) {
      throw new Error('adding the shop failed');
    }

    const meta = { source: 'OWNER' as const, userId: user.id };
    const [category] = (
      await records.create(project.id, user.id, 'categories', [{ name: 'Rings' }], meta)
    ).records;
    const created = await records.create(
      project.id,
      user.id,
      'products',
      [
        { name: 'Silver ring', price: 1200, category: category!.id, stock: 3, cost: 400 },
        { name: 'Gold necklace', price: 9900, description: 'Solid **gold**.' },
      ],
      meta,
    );
    [ringId, necklaceId] = created.records.map((record) => record.id) as [string, string];

    host = `${project.slug}.${testApp.app.get(AppConfigService).get('core').ROOT_DOMAIN}`;
    const fresh = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    const deployment = await deployments.create(fresh, 'OWNER');
    await deployments.runPublishJob(deployment.id);
  }, 120_000);

  afterAll(async () => {
    await site?.close();
    await dataSource?.destroy();
    await testApp?.close();
    await closeResetStateConnection();
  });

  it('publishes the shop and a page per product, with no private fields', async () => {
    const shop = await get('/shop').expect(200);
    expect(shop.text).toContain('Silver ring');
    expect(shop.text).toContain('href="/shop/gold-necklace"');
    const ring = await get('/shop/silver-ring').expect(200);
    expect(ring.text).toContain('$12.00');
    expect(ring.text).toContain('"@type":"Product"');
    expect(ring.text).toContain('>Rings</p>');
    expect(ring.text).not.toContain('$4.00');
    expect(ring.text).not.toContain('"cost"');
    expect((await get('/sitemap.xml').expect(200)).text).toContain('/shop/gold-necklace');
  });

  it('answers the App API on the site host', async () => {
    const status = await get('/_api/v1/status').expect(200);
    expect(status.body).toEqual({ ok: true, currency: 'USD' });
    await request(site.getHttpServer())
      .get('/_api/v1/status')
      .set('Host', `nope.example.com`)
      .expect(404);
  });

  it('refreshes live pages after records change, without a publish', async () => {
    const before = await dataSource
      .getRepository(ProjectEntity)
      .findOneByOrFail({ id: project.id });
    await records.update(
      project.id,
      'products',
      [
        { id: ringId, values: { price: 1500 } },
        { id: necklaceId, values: { active: false } },
      ],
      { source: 'OWNER' },
    );
    expect(await deployments.runDataRefresh(project.id)).toBe('done');
    const ring = await get('/shop/silver-ring').expect(200);
    expect(ring.text).toContain('$15.00');
    await get('/shop/gold-necklace').expect(404);
    expect((await get('/shop').expect(200)).text).not.toContain('Gold necklace');
    const after = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    expect(after.dataRevision).toBe(before.dataRevision + 1);
    // Already up to date: nothing to do.
    expect(await deployments.runDataRefresh(project.id)).toBe('done');
  });
});
