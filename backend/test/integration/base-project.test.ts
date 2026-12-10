import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CodeStoreService } from '../../src/code/code-store.service';
import { ENTITIES } from '../../src/database/entities';
import { authedAgent, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/**
 * MCP-FIRST-PLAN MF2.1 (MF0.9): every project starts from the base project it gets today. It must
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
