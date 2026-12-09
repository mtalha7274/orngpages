import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AdminFeaturesController } from '../../src/admin/admin-features.controller';
import { AdminTemplatesController } from '../../src/admin/admin-templates.controller';
import { CodeStoreService } from '../../src/code/code-store.service';
import { ENTITIES } from '../../src/database/entities';
import { authedAgent, projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/**
 * MCP-FIRST-PLAN MF2.1 (MF0.9): with no templates, every project starts from the base project it gets today. It must
 * build and render clean as a first impression, since the owner's own AI starts from it. Nothing in it changes: the
 * header and footer come with the first build (ours, or the connected AI's).
 */
describe('the base project (MCP-FIRST-PLAN MF2.1)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let store: CodeStoreService;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    store = testApp.app.get(CodeStoreService);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('a new project builds and renders clean, on Tailwind and the first theme', async () => {
    const user = await userFactory(dataSource)();
    const http = authedAgent(testApp.app, user);
    const created = await http.post('/api/v1/projects').send({ name: 'Pool Pros' }).expect(201);
    const projectId = (created.body as { id: string }).id;
    await store.ensureCode(projectId);

    const build = await store.buildCurrent(projectId);
    expect(build.ok).toBe(true);
    expect(build.diagnostics).toEqual([]);
    expect(build.warnings).toEqual([]);
    expect(Object.keys(build.pages)).toEqual(['/']);

    const files = await store.readFiles(projectId);
    for (const path of ['site.json', 'theme.json', 'src/Layout.tsx', 'src/pages/Home.tsx']) {
      expect([path, files.has(path)]).toEqual([path, true]);
    }
    expect(files.get('src/styles.css')).toMatch(/^@import "tailwindcss";/);
    const site = JSON.parse(files.get('site.json')!) as { name: string; pages: { path: string }[] };
    expect(site).toMatchObject({ name: 'Pool Pros', pages: [{ path: '/' }] });
    expect(JSON.parse(files.get('theme.json')!)).toMatchObject({ preset: THEME_PRESETS[0]!.id });

    // A clean first impression: the page renders, with nothing broken or made up on it.
    const home = build.pages['/']!;
    expect(home).toContain('<main id="main"');
    expect(home).toContain('href="#main"');
    expect(home).not.toMatch(/lorem ipsum|555-0|undefined|NaN|\[object Object\]/i);
    // Nothing the build gate would refuse later: no remote CSS or fonts, no scripts.
    const css = files.get('src/styles.css')!;
    expect(css).not.toMatch(/@import\s+(url\()?["']?https?:/);
    expect(home).not.toContain('<script');
  });
});

/**
 * MCP-FIRST-PLAN MF2.2 (MF0.5): the owner template gallery follows the AI chat. Off: the gallery, previews and starting
 * from a template answer 404, except for accounts that keep the chat; the admin's Templates page keeps working. The
 * public status tells pages for signed-out visitors which copy to show.
 */
describe('templates follow the AI chat switch (MCP-FIRST-PLAN MF2.2)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let admin: AdminFeaturesController;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    admin = testApp.app.get(AdminFeaturesController);
  });

  afterEach(async () => {
    await admin.setEveryone(
      'builderChat',
      { enabled: true, reason: 'test reset' },
      {} as never,
      null,
    );
    await dataSource.query(`DELETE FROM platform_settings`);
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const switchOff = () =>
    admin.setEveryone('builderChat', { enabled: false, reason: 'MCP first' }, {} as never, null);

  async function owner(features: string[] = []) {
    const user = await userFactory(dataSource)({ features });
    const project = await projectFactory(dataSource)({ userId: user.id });
    return { user, project, http: authedAgent(testApp.app, user) };
  }

  it('on (the default): the gallery is public and starting from a template is open, as before', async () => {
    const { project, http } = await owner();
    await request(testApp.app.getHttpServer()).get('/api/v1/templates').expect(200);
    expect(
      (await request(testApp.app.getHttpServer()).get('/api/v1/platform/status').expect(200)).body,
    ).toMatchObject({ builderChat: true });
    // Reaches the template code (and refuses the empty body), rather than answering 404.
    await http.post(`/api/v1/projects/${project.id}/template`).send({}).expect(422);
  });

  it('off: the gallery, previews and templates answer 404; the status says so', async () => {
    const { project, http } = await owner();
    await switchOff();
    const anonymous = request(testApp.app.getHttpServer());
    await anonymous.get('/api/v1/templates').expect(404);
    await anonymous.get('/api/v1/templates/some-template/preview').expect(404);
    expect((await anonymous.get('/api/v1/platform/status').expect(200)).body).toMatchObject({
      builderChat: false,
    });
    await http.get('/api/v1/templates').expect(404);
    await http.post(`/api/v1/projects/${project.id}/template`).send({}).expect(404);
    // A bad token is just a visitor.
    await anonymous.get('/api/v1/templates').set('Authorization', 'Bearer nope').expect(404);
  });

  it('off: an account that keeps the chat keeps templates; the admin library still works', async () => {
    const { project, http } = await owner(['builderChat']);
    await switchOff();
    await http.get('/api/v1/templates').expect(200);
    await http.post(`/api/v1/projects/${project.id}/template`).send({}).expect(422);
    const library = await testApp.app.get(AdminTemplatesController).list();
    expect(library).toHaveProperty('items');
  });
});
