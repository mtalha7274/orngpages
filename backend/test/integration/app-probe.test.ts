import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppDbService } from '../../src/apps/app-db.service';
import { AppProbeService } from '../../src/apps/probe/app-probe.service';
import { AppSeedService } from '../../src/apps/seed/app-seed.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES } from '../../src/database/entities';
import { PreviewHostService } from '../../src/preview/preview-host.service';
import { previewUrlFor } from '../../src/preview/preview-token';
import { REDIS_CLIENT } from '../../src/redis/redis.module';
import { APPS, appFiles } from '../app-set/apps';
import { baseProject } from '../app-set/harness';
import { projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const MANAGED_RE =
  /^(?:package\.json|index\.html|vite\.config\.ts|tsconfig\.json|src\/main\.tsx|src\/App\.tsx)$/;

/**
 * A book club screen added to the kanban app with three saves the server refuses, written the way a model slips
 * (and hidden from the build gate's static checks on purpose, so only pressing them shows it): a suggestion whose
 * `suggestedBy` (a link to members) gets the signed-in account's id, a recipe saved to a collection the app doesn't
 * have, and a vote that sets a select to a value outside its options.
 */
const CLUB_PAGE = `import { useState } from 'react';
import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { NAV } from '../nav';

const shelf = ['wish', 'list'].join('');

export default function Club() {
  const { user, loading } = useAuth();
  const cards = useRecords('cards', { sort: 'rank', limit: 20 });
  const suggest = useMutation('suggestions');
  const save = useMutation(shelf as never);
  const change = useMutation('cards');
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [recipe, setRecipe] = useState('');
  const [note, setNote] = useState('');

  if (loading) return null;
  if (!user) return <SignInCard />;
  const sent: Record<string, unknown> = { title };
  sent['suggested' + 'By'] = user.id;

  return (
    <AppShell nav={NAV}>
      <PageHeader title="Book club" />
      <form
        className="space-y-2"
        onSubmit={async (event) => {
          event.preventDefault();
          try {
            await suggest.create(sent as never);
            setNote('Thanks for the suggestion.');
          } catch {
            setNote('That suggestion did not save.');
          }
        }}
      >
        <Label htmlFor="book-title">Book title</Label>
        <Input id="book-title" required value={title} onChange={(event) => setTitle(event.target.value)} />
        <Button type="submit">Suggest a book</Button>
      </form>
      <Button className="mt-4" onClick={() => setAdding(true)}>Add recipe</Button>
      {adding ? (
        <div role="dialog" aria-label="New recipe" className="mt-4 space-y-2 rounded-xl border border-border p-4">
          <Label htmlFor="recipe-name">Recipe</Label>
          <Input id="recipe-name" value={recipe} onChange={(event) => setRecipe(event.target.value)} />
          <Button
            onClick={async () => {
              try {
                await save.create({ name: recipe } as never);
                setAdding(false);
              } catch {
                setNote('That recipe did not save.');
              }
            }}
          >
            Save recipe
          </Button>
        </div>
      ) : null}
      <ul className="mt-6 space-y-2">
        {cards.records.map((card) => (
          <li key={card.id} className="flex items-center justify-between gap-2">
            <span>{card.title}</span>
            <Button
              variant="ghost"
              onClick={() => {
                void change.update(card.id, { priority: ['Ur', 'gent'].join('') } as never).catch(() => setNote('That vote did not save.'));
              }}
            >
              Vote
            </Button>
          </li>
        ))}
      </ul>
      {note ? <p role="status">{note}</p> : null}
    </AppShell>
  );
}
`;

/** The kanban fixture plus the club screen, its two collections and two sample members. */
function clubFiles(kanban: Map<string, string>): Map<string, string> {
  const files = new Map(kanban);
  const site = JSON.parse(files.get('site.json')!) as { pages: Record<string, unknown>[] };
  site.pages.push({
    path: '/club',
    file: 'src/pages/Club.tsx',
    title: 'Book club',
    description: 'Suggest the next book.',
    inNav: false,
    render: 'app',
    access: 'signed-in',
  });
  files.set('site.json', JSON.stringify(site, null, 2));
  const schema = JSON.parse(files.get('app/schema.json')!) as {
    collections: Record<string, unknown>;
  };
  const open = {
    list: 'signedIn',
    view: 'signedIn',
    create: 'signedIn',
    update: 'signedIn',
    delete: 'signedIn',
  };
  schema.collections.members = {
    label: 'Members',
    kind: 'user-data',
    titleField: 'name',
    fields: { name: { type: 'text', required: true, max: 60 } },
    rules: open,
  };
  schema.collections.suggestions = {
    label: 'Suggestions',
    kind: 'user-data',
    titleField: 'title',
    fields: {
      title: { type: 'text', required: true, max: 120 },
      suggestedBy: { type: 'relation', to: 'members', required: true },
    },
    rules: open,
  };
  files.set('app/schema.json', JSON.stringify(schema, null, 2));
  const seed = JSON.parse(files.get('app/seed.json')!) as Record<string, unknown>;
  seed.members = [{ name: 'Ana' }, { name: 'Ben' }];
  files.set('app/seed.json', JSON.stringify(seed, null, 2));
  files.set('src/pages/Club.tsx', CLUB_PAGE);
  return files;
}

/** One of the 12-app set, as its first build writes it. */
async function fixture(id: string): Promise<Map<string, string>> {
  const app = APPS.find((candidate) => candidate.id === id)!;
  const files = await baseProject(app.pack, app.type);
  for (const [path, content] of appFiles(app)) files.set(path, content);
  return files;
}

/**
 * The interaction probe in the real preview (free, browser): a clean app's forms and buttons save and the probe
 * reports nothing and leaves the sample data as it found it; an app with mismatched writes is caught with the
 * server's own message for each.
 */
describe('the interaction probe', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let server: Server;
  let port: number;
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
    const front = express();
    front.use(testApp.app.get(PreviewHostService).middleware());
    front.use(testApp.app.getHttpAdapter().getInstance());
    server = await new Promise<Server>((resolve) => {
      const listening = front.listen(0, '127.0.0.1', () => resolve(listening));
    });
    port = (server.address() as AddressInfo).port;
  }, 120_000);

  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (previous === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previous;
  });

  /** An app saved as a first build writes it, its seed loaded; the preview's origin on this test's port. */
  async function saved(files: Map<string, string>, label: string) {
    const project = await projectFactory(dataSource)({ userId });
    const store = testApp.app.get(CodeStoreService);
    await store.ensureCode(project.id);
    const current = await store.readFiles(project.id);
    const result = await store.applyEdits(
      project.id,
      userId,
      [...files]
        .filter(([path, content]) => current.get(path) !== content && !MANAGED_RE.test(path))
        .map(([path, content]) => ({ kind: 'write' as const, path, content })),
      { source: 'AI', summary: label, saveWhatBuilds: true },
    );
    if (!result.ok) throw new Error(`saving ${label} failed: ${result.message}`);
    await testApp.app.get(AppSeedService).ensureLoaded(project.id);
    const url = new URL(
      previewUrlFor(testApp.app.get(AppConfigService), { id: project.id, previewEpoch: 0 }).url,
    );
    // Each probe starts under the per-minute request limits.
    const redis = testApp.app.get<Redis>(REDIS_CLIENT);
    const limits = await redis.keys('app-rate:*');
    if (limits.length > 0) await redis.del(...limits);
    return { projectId: project.id, origin: `http://${url.hostname}:${port}` };
  }

  /** Every preview record as stored, to compare before and after. */
  async function previewRows(projectId: string): Promise<string> {
    const rows = await testApp.app
      .get(AppDbService)
      .withAppScope(projectId, 'preview', (scope) =>
        scope.manager.query<Record<string, unknown>[]>(
          `SELECT id, collection, data, stock, "createdBy", "updatedAt", "deletedAt" FROM app_records WHERE "projectId"=$1 AND env='preview' ORDER BY id`,
          [projectId],
        ),
      );
    return JSON.stringify(rows);
  }

  for (const id of ['kanban', 'habits']) {
    it(`${id}: a clean app reports nothing and leaves the sample data as it was`, async () => {
      const { projectId, origin } = await saved(await fixture(id), `The ${id} app`);
      const before = await previewRows(projectId);
      const result = await testApp.app
        .get(AppProbeService)
        .probe(projectId, ['/', '/new'], { origin });
      if (!result) {
        console.warn(`${id} probe: skipped, Chromium didn't start.`);
        if (process.env.CI) throw new Error('Chromium must run in CI');
        return;
      }
      expect(result.paths).toEqual(['/', '/new']);
      // It really pressed something: the new card or habit form, and the habits' "Done".
      expect(result.pressed).toBeGreaterThan(0);
      expect(result.problems).toEqual([]);
      expect(await previewRows(projectId)).toBe(before);
    }, 120_000);
  }

  it("catches each mismatched save with the server's own words, and undoes what saved", async () => {
    const { projectId, origin } = await saved(clubFiles(await fixture('kanban')), 'The club app');
    const before = await previewRows(projectId);
    const result = await testApp.app
      .get(AppProbeService)
      .probe(projectId, ['/club', '/new'], { origin });
    if (!result) {
      if (process.env.CI) throw new Error('Chromium must run in CI');
      return;
    }
    const byTarget = new Map(result.problems.map((problem) => [problem.target?.name, problem]));
    expect(byTarget.get('suggestions')).toMatchObject({
      path: '/club',
      control: 'Suggest a book',
      kind: 'refused',
      status: 400,
    });
    expect(byTarget.get('suggestions')!.message).toContain(
      'suggestedBy must be the id of one of the members',
    );
    expect(byTarget.get('wishlist')).toMatchObject({
      control: 'Save recipe',
      status: 404,
      message: 'Collection not found',
    });
    expect(byTarget.get('cards')).toMatchObject({ control: 'Vote', status: 400 });
    expect(byTarget.get('cards')!.message).toContain('must be one of: Low, Normal, High');
    expect(result.problems).toHaveLength(3);
    // The new card from /new saved, and is gone again.
    expect(await previewRows(projectId)).toBe(before);
  }, 120_000);
});
