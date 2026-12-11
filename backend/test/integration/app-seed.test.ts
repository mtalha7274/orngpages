import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppSchemaSchema, DEFAULT_APP_SETTINGS } from '@repo/shared/app';
import { AppDataService } from '../../src/apps/app-data.service';
import { AppDbService } from '../../src/apps/app-db.service';
import { AppRecordsService } from '../../src/apps/app-records.service';
import { AppSeedService } from '../../src/apps/seed/app-seed.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES, UserEntity } from '../../src/database/entities';
import { previewUrlFor } from '../../src/preview/preview-token';
import { APPS, appFiles } from '../app-set/apps';
import { baseProject } from '../app-set/harness';
import { projectFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

/**
 * BUILDER-ENHANCEMENTS J4/J5: an app's `app/seed.json` loads into its PREVIEW only. The preview signs in as the demo
 * member (`$me`), who already has likes, a match and a message; the live site, and so every publish, never has a
 * sample row; a content collection shows its samples in the preview only until the owner adds their own.
 */
describe('app sample data in the preview (J4, J5)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let userId: string;
  let previous: string | undefined;

  const server = () => testApp.app.getHttpServer();

  /** A project with one of the 12 apps saved as its first build writes it. */
  async function appProject(id: string): Promise<string> {
    const app = APPS.find((candidate) => candidate.id === id)!;
    const project = await projectFactory(dataSource)({ userId });
    const store = testApp.app.get(CodeStoreService);
    await store.ensureCode(project.id);
    const files = await baseProject(app.pack, app.type);
    for (const [path, content] of appFiles(app)) {
      files.set(path, content);
    }
    const current = await store.readFiles(project.id);
    const result = await store.applyEdits(
      project.id,
      userId,
      [...files]
        .filter(
          ([path, content]) =>
            current.get(path) !== content &&
            !/^(?:package\.json|index\.html|vite\.config\.ts|tsconfig\.json|src\/main\.tsx|src\/App\.tsx)$/.test(
              path,
            ),
        )
        .map(([path, content]) => ({ kind: 'write' as const, path, content })),
      { source: 'AI', summary: `The ${id} app`, saveWhatBuilds: true },
    );
    if (!result.ok) {
      throw new Error(`saving the ${id} app failed: ${result.message}`);
    }
    return project.id;
  }

  async function rows(projectId: string, env: 'live' | 'preview') {
    return testApp.app
      .get(AppDbService)
      .withAppScope(projectId, env, (scope) =>
        scope.manager.query<{ collection: string; sample: boolean; createdBy: string | null }[]>(
          `SELECT collection, sample, "createdBy" FROM app_records WHERE "projectId" = $1 AND env = $2 AND "deletedAt" IS NULL`,
          [projectId, env],
        ),
      );
  }

  /** The runtime API as the builder's preview frame calls it. */
  function preview(projectId: string, method: 'get' | 'post', path: string, session?: string) {
    const url = new URL(
      previewUrlFor(testApp.app.get(AppConfigService), { id: projectId, previewEpoch: 0 }).url,
    );
    const client = request(server());
    const req = client[method](`/_api/v1/${path}`)
      .set('Host', url.host)
      .set('Origin', url.origin)
      .set('X-Orngpages-App', '1');
    return session ? req.set('X-Orngpages-Session', session) : req;
  }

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
    await signUpVerified(testApp, 'seed-owner@example.com');
    userId = (
      await dataSource
        .getRepository(UserEntity)
        .findOneByOrFail({ email: 'seed-owner@example.com' })
    ).id;
  }, 120_000);

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (previous === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previous;
  });

  it('loads the seed into the preview only, and the preview opens as the demo member with a match and a chat', async () => {
    const projectId = await appProject('dating');
    const seeds = testApp.app.get(AppSeedService);
    const loaded = (await seeds.ensureLoaded(projectId))!;
    expect(loaded.rows).toEqual({ profiles: 6, likes: 3, matches: 1, messages: 2 });
    expect(loaded.member).toEqual({ name: 'Sam' });
    expect(loaded.tryIt).toBe("like Ana back. Ana already likes you, so it's a match.");

    const inPreview = await rows(projectId, 'preview');
    expect(inPreview).toHaveLength(12);
    expect(inPreview.every((row) => row.sample && row.createdBy)).toBe(true);
    // Visitor data (people, likes, matches, messages) never reaches the live site, so no publish carries it.
    expect(await rows(projectId, 'live')).toEqual([]);

    // The builder's preview: a demo member to sign in as, then the app as Sam sees it.
    const me = await preview(projectId, 'get', 'auth/me').expect(200);
    expect(me.body.user).toBeNull();
    expect(me.body.demo.name).toBe('Sam');
    const signed = await preview(projectId, 'post', 'auth/demo').send({}).expect(200);
    const session = signed.body.session as string;
    const as = await preview(projectId, 'get', 'auth/me', session).expect(200);
    expect(as.body.user.id).toBe(me.body.demo.id);
    const likes = await preview(projectId, 'post', 'collections/likes/query', session)
      .send({})
      .expect(200);
    // Likes are "own" data: Sam reads his own like (of Chloe), never the two that others sent him (the swipe action
    // reads those to make a match).
    expect(
      likes.body.records.map((like: { fromId: string }) => like.fromId === as.body.user.id),
    ).toEqual([true]);
    const matches = await preview(projectId, 'post', 'collections/matches/query', session)
      .send({})
      .expect(200);
    expect(matches.body.records).toHaveLength(1);
    const messages = await preview(projectId, 'post', 'collections/messages/query', session)
      .send({})
      .expect(200);
    expect(messages.body.records.map((message: { text: string }) => message.text)).toContain(
      'Only if Biscuit comes too.',
    );

    // A second load with the same files changes nothing; taking the seed out takes the samples and the demo away.
    expect((await seeds.ensureLoaded(projectId))!.rows).toEqual(loaded.rows);
    const store = testApp.app.get(CodeStoreService);
    const removed = await store.applyEdits(
      projectId,
      userId,
      [{ kind: 'delete', path: 'app/seed.json' }],
      {
        source: 'AI',
        summary: 'No samples',
      },
    );
    expect(removed.ok).toBe(true);
    expect((await seeds.ensureLoaded(projectId))!.rows).toEqual({});
    expect(await rows(projectId, 'preview')).toEqual([]);
    const after = await preview(projectId, 'get', 'auth/me').expect(200);
    expect(after.body.demo).toBeUndefined();
    await preview(projectId, 'post', 'auth/demo').send({}).expect(400);
  }, 180_000);

  it('puts content samples live marked Sample (the owner edits them), and keeps visitor-data samples in the preview', async () => {
    const projectId = await appProject('cats');
    const seeds = testApp.app.get(AppSeedService);
    const loaded = (await seeds.ensureLoaded(projectId))!;
    expect(loaded.live).toEqual({ cats: 3 });
    // Content (cats) goes live, every row a sample; visitor data (outfits, verdicts) never does.
    const live = await rows(projectId, 'live');
    expect(live.map((row) => row.collection)).toEqual(['cats', 'cats', 'cats']);
    expect(live.every((row) => row.sample && row.createdBy === null)).toBe(true);
    const inPreview = await rows(projectId, 'preview');
    expect(new Set(inPreview.map((row) => row.collection))).toEqual(
      new Set(['outfits', 'verdicts']),
    );

    // A publish renders live records: the sample cats, and no visitor data at all.
    const files = await testApp.app.get(CodeStoreService).readFiles(projectId);
    const definition = {
      schema: AppSchemaSchema.parse(JSON.parse(files.get('app/schema.json')!)),
      settings: DEFAULT_APP_SETTINGS,
    };
    const published = await testApp.app.get(AppDataService).renderInput(projectId, definition);
    expect(published!.data.collections.cats!.map((cat) => cat.name)).toContain('Miso');
    expect(published!.data.collections.outfits).toEqual([]);
    expect(published!.data.collections.verdicts).toEqual([]);
    // The owner sees them in the dashboard as samples (publish readiness asks to replace them).
    expect(await testApp.app.get(AppRecordsService).sampleCounts(projectId)).toEqual({ cats: 3 });
    // The preview reads the owner's content from live, so the sample cats show there too.
    const cats = await preview(projectId, 'post', 'collections/cats/query').send({}).expect(200);
    expect(cats.body.records).toHaveLength(3);

    // The owner edits Miso (it's theirs now); a changed seed replaces only the samples left as they were.
    const miso = (
      await testApp.app.get(AppRecordsService).list(projectId, 'cats', { search: 'Miso' })
    ).records[0]!;
    await testApp.app
      .get(AppRecordsService)
      .update(projectId, 'cats', [{ id: miso.id, values: { name: 'Miso the critic' } }], {
        source: 'OWNER',
        userId,
      });
    const store = testApp.app.get(CodeStoreService);
    const seed = JSON.parse(files.get('app/seed.json')!) as { cats: Record<string, unknown>[] };
    seed.cats = seed.cats.map((cat) =>
      cat.$key === 'pickle' ? { ...cat, name: 'Pickle Jr' } : cat,
    );
    const changed = await store.applyEdits(
      projectId,
      userId,
      [{ kind: 'write', path: 'app/seed.json', content: JSON.stringify(seed) }],
      { source: 'AI', summary: 'Renamed a sample cat' },
    );
    expect(changed.ok).toBe(true);
    await seeds.ensureLoaded(projectId);
    const names = (
      await testApp.app.get(AppRecordsService).list(projectId, 'cats', {})
    ).records.map((cat) => cat.name);
    expect(names.toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([
      'Duchess',
      'Miso the critic',
      'Pickle Jr',
    ]);
    expect(await rows(projectId, 'live')).toHaveLength(3);
  }, 180_000);
});
