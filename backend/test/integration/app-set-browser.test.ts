import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Browser, chromium } from 'playwright';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppSeedService } from '../../src/apps/seed/app-seed.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES } from '../../src/database/entities';
import { PreviewHostService } from '../../src/preview/preview-host.service';
import { previewUrlFor } from '../../src/preview/preview-token';
import { APP_DATA_PATH, demoReadable, isSampleMode, SAMPLE_DATA_FILE } from '@repo/shared/app';
import { AppDataService } from '../../src/apps/app-data.service';
import { SiteBuildService } from '../../src/code/build/site-build.service';
import { MAKE_REAL_SUMMARY, makeRealFiles, planMakeReal } from '../../src/code/make-real';
import { fileForPagePath, renderCodeSite } from '../../src/code/publish/render-code-site';
import { APPS, appFiles, sampleAppFiles } from '../app-set/apps';
import { baseProject } from '../app-set/harness';
import { JOURNEYS, runJourney } from '../app-set/journeys';
import { projectFactory, userFactory } from '../factories';
import { browserRan } from '../require-browser';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../src/redis/redis.module';

/** Files the code store makes itself (the Vite scaffold): never part of a write. */
const MANAGED_RE =
  /^(?:package\.json|index\.html|vite\.config\.ts|tsconfig\.json|src\/main\.tsx|src\/App\.tsx)$/;

/**
 * BUILDER-ENHANCEMENTS J12 tier 1 (free, browser): four apps of the 12-app set driven in Chromium the way an owner
 * tries them first: dating (swipe, match, chat), kanban (add, move), barber (book a slot), quiz (answer, score).
 *
 * Each fixture is saved onto its app look with `CodeStoreService.applyEdits`, its `app/seed.json` loaded into the
 * preview by code (J4), and the real-URL preview (the API's preview host) opened signed in as the demo member, the
 * seed's `$me` (J5), then the journey's steps (`test/app-set/journeys.ts`) with a reload at the end.
 */
describe('J12 the app set in the browser (tier 1)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let server: Server;
  let port: number;
  let browser: Browser | null = null;
  let userId: string;
  let previous: string | undefined;

  beforeAll(async () => {
    previous = process.env.INTERACTIVE_APPS_ENABLED;
    process.env.INTERACTIVE_APPS_ENABLED = 'true';
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    userId = (await userFactory(dataSource)()).id;
    // As main.ts: the preview host answers its own hosts in front of the API (the App API stays the API's).
    const front = express();
    front.use(testApp.app.get(PreviewHostService).middleware());
    front.use(testApp.app.getHttpAdapter().getInstance());
    server = await new Promise<Server>((resolve) => {
      const listening = front.listen(0, '127.0.0.1', () => resolve(listening));
    });
    port = (server.address() as AddressInfo).port;
    browser = await chromium.launch().catch(() => null);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (previous === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previous;
  });

  type Mode = 'live' | 'sample' | 'real';

  /** One of the apps, saved and seeded; the preview's address on this test's port. In sample mode (K2) the project
   * goes on sample data first, as the runner does, and the write is the app's pages and seed only (K1). Made real
   * (K3): that sample build, then Make it real's one code save; where a check has to move to the server, the fake
   * model reply is the action and screen the full fixture already has (no model is called). */
  async function preparedApp(
    id: string,
    mode: Mode = 'live',
  ): Promise<{ base: string; projectId: string }> {
    const sample = mode !== 'live';
    const app = APPS.find((candidate) => candidate.id === id)!;
    const project = await projectFactory(dataSource)({ userId });
    const store = testApp.app.get(CodeStoreService);
    await store.ensureCode(project.id);
    if (sample) {
      const started = await store.applyEdits(
        project.id,
        userId,
        [{ kind: 'write', path: APP_DATA_PATH, content: SAMPLE_DATA_FILE }],
        { source: 'MIGRATION', summary: 'Started on sample data' },
      );
      if (!started.ok) {
        throw new Error(`putting the ${id} app on sample data failed: ${started.message}`);
      }
    }
    const files = await baseProject(app.pack, app.type);
    for (const [path, content] of sample ? sampleAppFiles(app) : appFiles(app)) {
      files.set(path, content);
    }
    const current = await store.readFiles(project.id);
    const saved = await store.applyEdits(
      project.id,
      userId,
      [...files]
        .filter(([path, content]) => current.get(path) !== content && !MANAGED_RE.test(path))
        .map(([path, content]) => ({ kind: 'write' as const, path, content })),
      { source: 'AI', summary: `The ${id} app`, saveWhatBuilds: true },
    );
    if (!saved.ok) {
      throw new Error(`saving the ${id} app failed: ${saved.message}`);
    }
    if (mode === 'real') {
      const now = await store.readFiles(project.id);
      const plan = planMakeReal(now);
      if (!plan.ok) throw new Error(`making the ${id} app real: ${plan.reason}`);
      const full = appFiles(app);
      const moved = new Map<string, string>();
      if (plan.logic.length > 0) {
        moved.set('app/actions.json', full.get('app/actions.json')!);
        for (const problem of plan.logic) moved.set(problem.file, full.get(problem.file)!);
      }
      const write = makeRealFiles(now, plan, moved);
      if ('error' in write) throw new Error(`making the ${id} app real: ${write.error}`);
      const real = await store.applyEdits(
        project.id,
        userId,
        [...write.files].map(([path, content]) => ({ kind: 'write' as const, path, content })),
        { source: 'MIGRATION', summary: MAKE_REAL_SUMMARY },
      );
      if (!real.ok) throw new Error(`making the ${id} app real failed: ${real.message}`);
      if (isSampleMode(await store.readFiles(project.id))) {
        throw new Error(`the ${id} app is still on sample data after Make it real`);
      }
    }
    await testApp.app.get(AppSeedService).ensureLoaded(project.id);
    const url = new URL(
      previewUrlFor(testApp.app.get(AppConfigService), { id: project.id, previewEpoch: 0 }).url,
    );
    return { base: `http://${url.hostname}:${port}`, projectId: project.id };
  }

  // K5: each journey three times: the app saved with its own backend files (live), the app as a sample-mode first
  // build writes its pages and seed (the schema worked out by code, the preview's access open), and that sample build
  // made real by K3 (live rules, sign-in, the moved checks as actions).
  const LABEL: Record<Mode, string> = { live: '', sample: ' (sample mode)', real: ' (made real)' };
  for (const [journey, mode] of JOURNEYS.flatMap((entry) =>
    (['live', 'sample', 'real'] as const).map((each) => [entry, each] as const),
  )) {
    it(`${journey.app}${LABEL[mode]}: ${journey.name} (${journey.steps.length} steps)`, async () => {
      // Thirteen journeys back to back from one address: each starts under the per-minute request limits.
      const redis = testApp.app.get<Redis>(REDIS_CLIENT);
      const limits = [
        ...(await redis.keys('app-rate:*')),
        ...(await redis.keys('{*:default}:hits')),
        ...(await redis.keys('{*:default}:blocked')),
      ];
      if (limits.length > 0) await redis.del(...limits);
      const { base } = await preparedApp(journey.app, mode);
      if (!browserRan(browser, `J12 ${journey.app}`)) return;
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', (response) => {
        // The app's own API calls; the preview's visit counter isn't served in this test.
        if (response.status() >= 400 && new URL(response.url()).pathname.startsWith('/_api/')) {
          errors.push(
            `${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`,
          );
        }
      });
      try {
        // The builder's frame signs in as the demo member by itself (J5); a top-level tab does it here.
        await page.goto(`${base}/`);
        const signedIn = await page.evaluate(async () => {
          const response = await fetch('/_api/v1/auth/demo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Orngpages-App': '1' },
            body: '{}',
          });
          const body = (await response.json()) as { session?: string };
          if (body.session) localStorage.setItem('orngpages-session', body.session);
          return Boolean(body.session);
        });
        expect(signedIn).toBe(true);
        await runJourney(page, base, journey).catch(async (error: unknown) => {
          const text = (
            await page
              .locator('body')
              .innerText()
              .catch(() => '')
          ).slice(0, 1500);
          throw new Error(
            `${String(error).split('\n')[0]}\nOn screen (${page.url()}): ${text}\nErrors: ${errors.slice(0, 5).join(' | ')}`,
          );
        });
      } finally {
        await context.close();
      }
    }, 180_000);
  }

  // K3: after Make it real, only the two people in a match read its chat, and nobody adds a match without the like
  // action (the action holds the create grant, so the preset's direct create is off).
  it('dating made real: an outsider reads no chat and cannot add a match directly', async () => {
    const { base } = await preparedApp('dating', 'real');
    if (!browserRan(browser, 'K3 dating privacy')) return;
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${base}/`);
      const seen = await page.evaluate(async () => {
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which can't share scope
        const call = async (path: string, body: unknown, session?: string) => {
          const response = await fetch(`/_api/v1/${path}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Orngpages-App': '1',
              ...(session ? { 'X-Orngpages-Session': session } : {}),
            },
            body: JSON.stringify(body),
          });
          return {
            status: response.status,
            body: (await response.json()) as Record<string, unknown>,
          };
        };
        const member = (await call('auth/demo', {})).body.session as string;
        const outsider = await call('auth/request', { email: 'outsider@example.com' });
        const session = outsider.body.session as string;
        const outsiderId = (outsider.body.user as { id?: string } | undefined)?.id ?? 'x';
        // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which can't share scope
        const count = (result: { body: Record<string, unknown> }) =>
          (result.body.records as unknown[] | undefined)?.length ?? -1;
        return {
          outsiderSees: count(await call('collections/messages/query', { limit: 100 }, session)),
          memberSees: count(await call('collections/messages/query', { limit: 100 }, member)),
          forged: (
            await call(
              'collections/matches',
              { aId: outsiderId, bId: '00000000-0000-4000-8000-000000000001' },
              session,
            )
          ).status,
        };
      });
      expect(seen.outsiderSees).toBe(0);
      expect(seen.memberSees).toBeGreaterThan(0);
      expect(seen.forged).toBeGreaterThanOrEqual(400);
    } finally {
      await context.close();
    }
  }, 180_000);

  // K4: an app published while still on sample data is a demo. Its pages carry the sample data; the kit answers every
  // call in the browser (nothing reaches the server), each visitor's changes stay in their own browser, and the site
  // says it's a demo.
  it('kanban published as a demo: samples on screen, changes kept per visitor, no server calls', async () => {
    const { projectId } = await preparedApp('kanban', 'sample');
    if (!browserRan(browser, 'K4 demo publish')) return;
    const store = testApp.app.get(CodeStoreService);
    const appData = testApp.app.get(AppDataService);
    const files = await store.readFiles(projectId);
    const build = await new SiteBuildService().build(files);
    expect(build.ok).toBe(true);
    const definition = build.app!;
    const rendered = await renderCodeSite(new SiteBuildService(), {
      files,
      siteUrl: 'http://127.0.0.1',
      publishedAt: new Date(),
      formEndpoint: '/_forms/contact',
      siteSettings: { businessName: 'Team board', socials: {} },
      assets: {},
      app: await appData.renderInput(projectId, {
        ...definition,
        schema: demoReadable(definition.schema!),
      }),
      demo: await appData.demoData(projectId, definition),
    });
    const published = new Map(rendered.files.map((file) => [file.path, file]));
    const site = express();
    const apiCalls: string[] = [];
    site.use((req, res) => {
      if (req.path.startsWith('/_api/')) {
        apiCalls.push(`${req.method} ${req.path}`);
        res.status(500).json({ message: 'a demo never calls the server' });
        return;
      }
      const file =
        published.get(req.path.replace(/^\//, '')) ??
        published.get(fileForPagePath(req.path)) ??
        published.get('app-shell.html');
      if (!file) {
        res.status(404).end();
        return;
      }
      res.type(file.contentType).send(file.body);
    });
    const demoServer = await new Promise<Server>((resolve) => {
      const listening = site.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const base = `http://127.0.0.1:${(demoServer.address() as AddressInfo).port}`;
    try {
      const first = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await first.newPage();
      await page.goto(`${base}/`);
      await page.getByText('Demo · your changes stay in this browser').waitFor({ timeout: 10_000 });
      await runJourney(page, base, {
        app: 'kanban',
        name: 'demo',
        steps: [
          { see: 'Order new shelving' },
          { go: '/new' },
          { fill: 'Title', with: 'Book the van for Friday' },
          { click: 'Add card' },
          { see: 'Added to To do.' },
          { go: '/' },
          { see: 'Book the van for Friday' },
          { reload: true },
          { see: 'Book the van for Friday' },
        ],
      });
      await first.close();
      // Another visitor starts from the samples: the first one's card stayed in their browser.
      const second = await browser.newContext();
      const other = await second.newPage();
      await other.goto(`${base}/`);
      await other.getByText('Order new shelving').first().waitFor({ timeout: 10_000 });
      expect(await other.getByText('Book the van for Friday').count()).toBe(0);
      await second.close();
      expect(apiCalls).toEqual([]);
    } finally {
      await new Promise((resolve) => demoServer.close(resolve));
    }
  }, 180_000);
});
