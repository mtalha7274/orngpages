/* oxlint-disable no-await-in-loop -- links, saves and checks happen in order. */
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  AppSchemaSchema,
  AppAuthSchema,
  DEFAULT_APP_SETTINGS,
  type AppDefinition,
} from '@repo/shared/app';
import { AppSiteService } from '../../src/apps/app-api/app-site.service';
import { AppDbService } from '../../src/apps/app-db.service';
import { DataRefreshScheduler } from '../../src/apps/data-refresh.scheduler';
import { AppRecordsService } from '../../src/apps/app-records.service';
import { DataLinkService } from '../../src/apps/data-link/data-link.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  DeploymentEntity,
  ENTITIES,
  ProjectEntity,
  ProjectLogEntryEntity,
  UserEntity,
} from '../../src/database/entities';
import { previewUrlFor } from '../../src/preview/preview-token';
import { ProjectLifecycleService } from '../../src/publishing/project-lifecycle.service';
import { PublishReadinessService } from '../../src/publishing/publish-readiness.service';
import { projectFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

const HOME_SCHEMA = {
  version: 1,
  collections: {
    menu: {
      label: 'Menu',
      kind: 'content',
      titleField: 'name',
      fields: {
        name: { type: 'text', required: true, max: 80 },
        slug: { type: 'slug', from: 'name' },
        price: { type: 'money' },
      },
      pages: { path: '/menu/:slug', file: 'src/pages/MenuItem.tsx' },
      rules: { list: 'true', view: 'true', create: 'owner', update: 'owner', delete: 'owner' },
    },
    bookings: {
      label: 'Bookings',
      kind: 'user-data',
      titleField: 'guest',
      fields: {
        guest: { type: 'text', required: true, max: 40, personal: false },
        day: { type: 'date' },
      },
      rules: { list: 'owner', view: 'owner', create: 'true', update: 'owner', delete: 'owner' },
    },
  },
};
const HOME_AUTH = { version: 1, signup: 'open', roles: ['member', 'staff'], defaultRole: 'member' };
const MENU_PAGE = `import { useRecord } from '@orngpages/site-kit';

export default function MenuItem() {
  const item = useRecord('menu');
  return (
    <main className="px-6 py-10">
      <h1 className="text-3xl font-semibold">{item.name}</h1>
    </main>
  );
}
`;
const MENU_ONLY = { version: 1, collections: { menu: HOME_SCHEMA.collections.menu } };
const TEAM_PAGE = `export default function Team() {
  return (
    <main className="px-6 py-10">
      <h1 className="text-3xl font-semibold">Team</h1>
    </main>
  );
}
`;
const authed = (req: request.Test, token: string) => req.set('Authorization', `Bearer ${token}`);
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * SHARED-DATA-PLAN SD7: a project uses another project's data. The link's rules, the data setup kept in step both
 * ways, data that follows the home (owner, visitors), links that end with a move or a delete, the publish order and a
 * linked site that takes no orders.
 */
describe('one database, two sites (SHARED-DATA-PLAN)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let code: CodeStoreService;
  let links: DataLinkService;
  let records: AppRecordsService;
  let previousApps: string | undefined;
  let emails = 0;

  const server = () => testApp.app.getHttpServer();

  beforeAll(async () => {
    previousApps = process.env.INTERACTIVE_APPS_ENABLED;
    process.env.INTERACTIVE_APPS_ENABLED = 'true';
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    code = testApp.app.get(CodeStoreService);
    links = testApp.app.get(DataLinkService);
    records = testApp.app.get(AppRecordsService);
  }, 120_000);

  afterEach(async () => {
    await links.idle();
    testApp.mail.clear();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (previousApps === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previousApps;
  });

  async function owner(): Promise<{ id: string; token: string }> {
    emails += 1;
    const signed = await signUpVerified(testApp, `shared-${emails}@example.com`);
    return { id: signed.response.body.user.id as string, token: signed.accessToken };
  }

  async function project(userId: string, name: string): Promise<string> {
    const created = await projectFactory(dataSource)({ userId, name });
    await code.ensureCode(created.id);
    return created.id;
  }

  async function save(projectId: string, userId: string, files: Record<string, string>) {
    const result = await code.applyEdits(
      projectId,
      userId,
      Object.entries(files).map(([path, content]) => ({ kind: 'write' as const, path, content })),
      { source: 'OWNER', summary: 'Test change' },
    );
    if (!result.ok)
      throw new Error(`save failed: ${result.message} ${JSON.stringify(result.diagnostics)}`);
    return result;
  }

  /** A booking app with a menu (record pages) and bookings (visitor data), its data setup saved. */
  async function home(userId: string, name = 'Pool Pros'): Promise<string> {
    const id = await project(userId, name);
    await save(id, userId, {
      'src/pages/MenuItem.tsx': MENU_PAGE,
      'app/schema.json': json(HOME_SCHEMA),
      'app/auth.json': json(HOME_AUTH),
    });
    return id;
  }

  /** A menu with record pages and no sign-in. */
  async function menuHome(userId: string, name = 'Pool Pros'): Promise<string> {
    const id = await project(userId, name);
    await save(id, userId, {
      'src/pages/MenuItem.tsx': MENU_PAGE,
      'app/schema.json': json(MENU_ONLY),
    });
    return id;
  }

  /** Adds a page for signed-in visitors only, which needs app/auth.json. */
  async function teamPage(projectId: string, userId: string, extra: Record<string, string> = {}) {
    const site = JSON.parse((await files(projectId)).get('site.json')!) as {
      pages: Record<string, unknown>[];
    };
    site.pages.push({
      path: '/team',
      file: 'src/pages/Team.tsx',
      title: 'Team',
      description: 'For the team.',
      render: 'app',
      access: 'signed-in',
    });
    await save(projectId, userId, {
      'src/pages/Team.tsx': TEAM_PAGE,
      'site.json': json(site),
      ...extra,
    });
  }

  const files = (projectId: string) => code.readFiles(projectId);
  const schemaOf = async (projectId: string) =>
    JSON.parse((await files(projectId)).get('app/schema.json') ?? 'null') as
      typeof HOME_SCHEMA | null;
  const homeIdOf = async (projectId: string) =>
    (await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })).dataHomeId;
  const notes = async (projectId: string) =>
    (
      await dataSource
        .getRepository(ProjectLogEntryEntity)
        .find({ where: { projectId, author: 'SYSTEM' }, order: { id: 'ASC' } })
    ).map((entry) => entry.text);

  it('links over the owner API: copies the setup without record pages, and says where the data lives', async () => {
    const user = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Staff dashboard');

    const before = await authed(
      request(server()).get(`/api/v1/projects/${guestId}/data-home`),
      user.token,
    ).expect(200);
    expect(before.body).toMatchObject({ home: null, linked: [], blocked: null });
    expect(before.body.candidates).toEqual([{ id: homeId, name: 'Pool Pros' }]);

    const linked = await authed(
      request(server()).put(`/api/v1/projects/${guestId}/data-home`),
      user.token,
    )
      .send({ homeId })
      .expect(200);
    expect(linked.body).toMatchObject({
      home: { id: homeId, name: 'Pool Pros' },
      hiddenRecords: 0,
    });

    const copy = await files(guestId);
    const schema = JSON.parse(copy.get('app/schema.json')!) as typeof HOME_SCHEMA;
    expect(Object.keys(schema.collections)).toEqual(['menu', 'bookings']);
    expect('pages' in schema.collections.menu).toBe(false);
    expect(JSON.parse(copy.get('app/auth.json')!)).toEqual(HOME_AUTH);
    // The home keeps its record pages.
    expect((await schemaOf(homeId))!.collections.menu.pages).toEqual(
      HOME_SCHEMA.collections.menu.pages,
    );

    const homeState = await authed(
      request(server()).get(`/api/v1/projects/${homeId}/data-home`),
      user.token,
    ).expect(200);
    expect(homeState.body.linked).toEqual([{ id: guestId, name: 'Staff dashboard' }]);
    expect(homeState.body.candidates).toEqual([]);
    expect(homeState.body.blocked).toMatch(/Other projects use this project's data/);

    // Linking again changes nothing.
    const again = await links.link(user.id, guestId, homeId);
    expect(again.home).toEqual({ id: homeId, name: 'Pool Pros' });
    expect(await notes(guestId)).toHaveLength(1);
    expect((await notes(guestId))[0]).toMatch(/now uses the data of Pool Pros/);
    expect((await notes(homeId))[0]).toMatch(/Staff dashboard now uses this project's data/);
  });

  it('refuses links that break the rules', async () => {
    const user = await owner();
    const other = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Dashboard');
    const strangerHome = await home(other.id, 'Someone else');
    const bare = await project(user.id, 'No data yet');

    await expect(links.link(user.id, guestId, guestId)).rejects.toThrow(/its own data/);
    await expect(links.link(user.id, guestId, strangerHome)).rejects.toThrow(/not in your account/);
    await expect(links.link(user.id, guestId, bare)).rejects.toThrow(/has no data yet/);
    await authed(request(server()).put(`/api/v1/projects/${guestId}/data-home`), other.token)
      .send({ homeId })
      .expect(404);

    await links.link(user.id, guestId, homeId);
    // No chains: a linked project isn't a home, and a home can't use another's data.
    const third = await project(user.id, 'Third');
    await expect(links.link(user.id, third, guestId)).rejects.toThrow(
      /uses another project's data itself/,
    );
    const secondHome = await home(user.id, 'Second home');
    await expect(links.link(user.id, homeId, secondHome)).rejects.toThrow(
      /Other projects use this project's data/,
    );
    await expect(links.link(user.id, guestId, secondHome)).rejects.toThrow(
      /already uses another project's data/,
    );

    // At most five projects per home.
    for (let n = 0; n < 4; n += 1) {
      await links.link(user.id, await project(user.id, `Extra ${n}`), homeId);
    }
    await expect(links.link(user.id, third, homeId)).rejects.toThrow(/the most it can/);

    // A project with a store keeps its own data.
    const shop = await project(user.id, 'Shop');
    await dataSource.getRepository(ProjectEntity).update(shop, { capabilities: ['store'] });
    await expect(links.link(user.id, shop, secondHome)).rejects.toThrow(/has a store/);
    expect(await homeIdOf(shop)).toBeNull();
  });

  it('makes no new link with our own database off, and keeps the ones there are (SD10)', async () => {
    const user = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Dashboard');
    const third = await project(user.id, 'Another');
    await links.link(user.id, guestId, homeId);
    expect((await links.state(user.id, third)).offered).toBe(true);

    await dataSource
      .getRepository(UserEntity)
      .update({ id: user.id }, { featuresOff: ['builtInBackend'] });
    expect((await links.state(user.id, third)).offered).toBe(false);
    await expect(links.link(user.id, third, homeId)).rejects.toThrow(/same Supabase project/);
    expect((await links.state(user.id, guestId)).home?.id).toBe(homeId);
    expect((await links.unlink(user.id, guestId)).home).toBeNull();
  });

  it("refuses, and undoes the link, when the linked project's pages don't work with the home's data", async () => {
    const user = await owner();
    // The home has no sign-in; the dashboard has a page for signed-in people only.
    const homeId = await menuHome(user.id);
    const guestId = await project(user.id, 'Task board');
    await teamPage(guestId, user.id, { 'app/auth.json': json(HOME_AUTH) });
    await expect(links.link(user.id, guestId, homeId)).rejects.toThrow(
      /don't work with Pool Pros's data/,
    );
    expect(await homeIdOf(guestId)).toBeNull();
    expect((await files(guestId)).has('app/auth.json')).toBe(true);
    expect(await notes(guestId)).toEqual([]);
  });

  it('keeps the data setup in step both ways', async () => {
    const user = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Dashboard');
    await links.link(user.id, guestId, homeId);

    // A change in the home reaches the linked project.
    const changed = structuredClone(HOME_SCHEMA) as typeof HOME_SCHEMA & {
      collections: Record<string, unknown>;
    };
    (changed.collections.bookings.fields as Record<string, unknown>).time = { type: 'time' };
    await save(homeId, user.id, { 'app/schema.json': json(changed) });
    await links.idle();
    const copied = (await schemaOf(guestId))!;
    expect(Object.keys(copied.collections.bookings.fields)).toContain('time');
    expect('pages' in copied.collections.menu).toBe(false);

    // A change in the linked project is saved in the home first, its record pages kept.
    const fromGuest = structuredClone(copied) as typeof copied & {
      collections: Record<string, unknown>;
    };
    (fromGuest.collections.bookings.fields as Record<string, unknown>).notes = { type: 'longText' };
    await save(guestId, user.id, { 'app/schema.json': json(fromGuest) });
    const homeSchema = (await schemaOf(homeId))!;
    expect(Object.keys(homeSchema.collections.bookings.fields)).toEqual([
      'guest',
      'day',
      'time',
      'notes',
    ]);
    expect(homeSchema.collections.menu.pages).toEqual(HOME_SCHEMA.collections.menu.pages);
    const versions = await code.listVersions(homeId, 1);
    expect(versions[0]!.summary).toBe('Test change (from Dashboard)');

    // Record pages and the store stay in the home.
    const withPages = structuredClone(fromGuest);
    (withPages.collections.menu as Record<string, unknown>).pages = {
      path: '/dishes/:slug',
      file: 'src/pages/Dish.tsx',
    };
    const pages = await code.applyEdits(
      guestId,
      user.id,
      [
        { kind: 'write', path: 'src/pages/Dish.tsx', content: MENU_PAGE },
        { kind: 'write', path: 'app/schema.json', content: json(withPages) },
      ],
      { source: 'OWNER', summary: 'Dish pages' },
    );
    expect(!pages.ok && pages.message).toMatch(/can't have record pages/);
  });

  it('refuses a change from the linked project that would break its home, and changes neither', async () => {
    const user = await owner();
    const homeId = await menuHome(user.id);
    await teamPage(homeId, user.id, { 'app/auth.json': json(HOME_AUTH) });
    const guestId = await project(user.id, 'Dashboard');
    await links.link(user.id, guestId, homeId);
    expect((await files(guestId)).has('app/auth.json')).toBe(true);
    // The dashboard has no signed-in pages, so it builds without sign-in; the home's team page doesn't.
    const refused = await code.applyEdits(
      guestId,
      user.id,
      [{ kind: 'delete', path: 'app/auth.json' }],
      { source: 'OWNER', summary: 'No sign-in' },
    );
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.message).toMatch(
      /would break .+, which this project's data belongs to/,
    );
    expect((await files(homeId)).has('app/auth.json')).toBe(true);
    expect((await files(guestId)).has('app/auth.json')).toBe(true);
  });

  it("runs on the home's data: owner records, the preview's visitors, and its own records come back after", async () => {
    const user = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Dashboard');
    // The dashboard's own record, made before the link.
    await save(guestId, user.id, {
      'src/pages/MenuItem.tsx': MENU_PAGE,
      'app/schema.json': json({ version: 1, collections: { menu: HOME_SCHEMA.collections.menu } }),
    });
    await records.create(guestId, user.id, 'menu', [{ name: 'Old own dish' }], { source: 'OWNER' });

    await records.create(homeId, user.id, 'menu', [{ name: 'Chlorine check', price: 4500 }], {
      source: 'OWNER',
    });
    const linked = await links.link(user.id, guestId, homeId);
    expect(linked.hiddenRecords).toBe(1);
    expect(linked.replaced).toContain('app/schema.json');

    // The owner's records routes on the dashboard read and write the home's records.
    const listed = await authed(
      request(server()).get(`/api/v1/projects/${guestId}/app/records/menu`),
      user.token,
    ).expect(200);
    expect(listed.body.records.map((record: { name: string }) => record.name)).toEqual([
      'Chlorine check',
    ]);
    await authed(request(server()).post(`/api/v1/projects/${guestId}/app/records/menu`), user.token)
      .send({ records: [{ name: 'Filter clean', price: 6000 }] })
      .expect(201);
    expect(
      (await records.list(homeId, 'menu')).records
        .map((record) => String(record.name))
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(['Chlorine check', 'Filter clean']);
    expect(await testApp.app.get(AppDbService).dataProjectId(guestId)).toBe(homeId);

    // The dashboard's preview runs on the home's preview data and rules.
    await records.create(
      homeId,
      user.id,
      'bookings',
      [{ guest: 'Ana' }],
      { source: 'OWNER' },
      { env: 'preview' },
    );
    const preview = (projectId: string, method: 'get' | 'post', path: string, session?: string) => {
      const url = new URL(
        previewUrlFor(testApp.app.get(AppConfigService), { id: projectId, previewEpoch: 0 }).url,
      );
      const client = request(server());
      const req = client[method](`/_api/v1/${path}`)
        .set('Host', url.host)
        .set('Origin', url.origin)
        .set('X-Orngpages-App', '1');
      return session ? req.set('X-Orngpages-Session', session) : req;
    };
    const menu = await preview(guestId, 'post', 'collections/menu/query').send({}).expect(200);
    expect(menu.body.records.map((record: { name: string }) => record.name).toSorted()).toEqual([
      'Chlorine check',
      'Filter clean',
    ]);
    // Bookings are the owner's to list, on either site: a visitor sees none.
    for (const site of [guestId, homeId]) {
      const bookings = await preview(site, 'post', 'collections/bookings/query')
        .send({})
        .expect(200);
      expect(bookings.body.records).toEqual([]);
    }
    // A visitor who signs in on the dashboard's preview is one of the home's accounts, and their booking is the home's.
    const signed = await preview(guestId, 'post', 'auth/request')
      .send({ email: 'ben@example.com' })
      .expect(200);
    const session = signed.body.session as string;
    await preview(guestId, 'post', 'collections/bookings', session)
      .send({ guest: 'Ben' })
      .expect(201);
    expect(
      (await records.list(homeId, 'bookings', { env: 'preview' })).records
        .map((record) => String(record.guest))
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(['Ana', 'Ben']);
    const accounts = await authed(
      request(server()).get(`/api/v1/projects/${homeId}/app/users?env=preview`),
      user.token,
    ).expect(200);
    expect(JSON.stringify(accounts.body)).toContain('ben@example.com');

    // The dashboard takes no orders.
    const store = await request(server())
      .get('/_api/v1/store')
      .set(
        'Host',
        new URL(
          previewUrlFor(testApp.app.get(AppConfigService), { id: guestId, previewEpoch: 0 }).url,
        ).host,
      );
    expect(store.status).toBe(404);

    // Back to its own data: its own record is there again, and it keeps its copy of the setup.
    const stopped = await authed(
      request(server()).delete(`/api/v1/projects/${guestId}/data-home`),
      user.token,
    ).expect(200);
    expect(stopped.body.home).toBeNull();
    expect((await records.list(guestId, 'menu')).records.map((record) => record.name)).toEqual([
      'Old own dish',
    ]);
    expect(Object.keys((await schemaOf(guestId))!.collections)).toEqual(['menu', 'bookings']);
    expect((await notes(guestId)).at(-1)).toMatch(/uses its own data again/);
  });

  it("can't publish before its home, and ends links when a project is deleted or moves", async () => {
    const user = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Dashboard');
    await links.link(user.id, guestId, homeId);
    const readiness = testApp.app.get(PublishReadinessService);
    const guest = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: guestId });
    expect((await readiness.check(guest)).blocking).toContainEqual(
      expect.stringMatching(/Publish Pool Pros first/),
    );

    // Deleting the home: the dashboard uses its own data again.
    const homeRow = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: homeId });
    await testApp.app.get(ProjectLifecycleService).softDelete(homeRow);
    expect(await homeIdOf(guestId)).toBeNull();
    expect(await testApp.app.get(AppDbService).dataProjectId(guestId)).toBe(guestId);
    expect((await notes(guestId)).at(-1)).toMatch(/Pool Pros was deleted/);

    // A move to another account ends the link too.
    const secondHome = await home(user.id, 'Second home');
    await links.link(user.id, guestId, secondHome);
    const recipient = await owner();
    await authed(request(server()).post(`/api/v1/projects/${guestId}/transfer`), user.token)
      .send({ email: `shared-${emails}@example.com` })
      .expect(201);
    const token = new URL(
      testApp.mail.sent
        .findLast((mail) => mail.subject === 'Project ownership invitation')!
        .html.match(/href="([^"]+)"/)![1]!,
    ).pathname
      .split('/')
      .at(-1)!;
    await authed(
      request(server()).post(`/api/v1/project-transfers/${token}/accept`),
      recipient.token,
    ).expect(201);
    expect(await homeIdOf(guestId)).toBeNull();
    expect(await testApp.app.get(AppDbService).dataProjectId(guestId)).toBe(guestId);
    expect((await notes(secondHome)).at(-1)).toMatch(/no longer uses this project's data/);
  });

  /** Marks a project published with this app definition (no render: the App API reads the row). */
  async function publishAs(projectId: string, definition: AppDefinition) {
    const row = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: projectId });
    const repo = dataSource.getRepository(DeploymentEntity);
    const deployment = await repo.save(
      repo.create({
        projectId,
        status: 'LIVE',
        contentVersion: row.contentVersion,
        triggeredBy: 'OWNER',
        snapshot: {
          theme: row.theme,
          siteSettings: row.siteSettings,
          seo: {},
          sections: [],
          assets: {},
          schemaVersion: 1,
        },
        appDefinition: definition,
      }),
    );
    await dataSource
      .getRepository(ProjectEntity)
      .update(projectId, { status: 'PUBLISHED', activeDeploymentId: deployment.id });
    return row.slug;
  }

  it("goes live on its home's published setup, and only once the home has what its pages use", async () => {
    const user = await owner();
    const homeId = await home(user.id);
    const guestId = await project(user.id, 'Dashboard');
    await links.link(user.id, guestId, homeId);
    const { ROOT_DOMAIN } = testApp.app.get(AppConfigService).get('core');
    const guestDefinition: AppDefinition = {
      schema: AppSchemaSchema.parse(JSON.parse((await files(guestId)).get('app/schema.json')!)),
      settings: DEFAULT_APP_SETTINGS,
      auth: AppAuthSchema.parse(HOME_AUTH),
    };
    const guestSlug = await publishAs(guestId, guestDefinition);
    const sites = testApp.app.get(AppSiteService);
    // The home isn't live: the dashboard's live site has no App API, and it can't publish.
    expect(await sites.resolveCurrent(`${guestSlug}.${ROOT_DOMAIN}`)).toBeNull();
    const readiness = testApp.app.get(PublishReadinessService);
    const guestRow = () => dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: guestId });
    expect((await readiness.check(await guestRow())).blocking).toContainEqual(
      expect.stringMatching(/isn't published\. Publish .+ first/),
    );

    // The home live without bookings: still blocked, naming what's missing.
    const menuOnly = AppSchemaSchema.parse(MENU_ONLY);
    await publishAs(homeId, {
      schema: menuOnly,
      settings: DEFAULT_APP_SETTINGS,
      auth: AppAuthSchema.parse(HOME_AUTH),
    });
    expect((await readiness.check(await guestRow())).blocking).toContainEqual(
      expect.stringMatching(/data changes that aren't live yet \(bookings\)/),
    );
    // The dashboard's live API runs on the home's published setup and data, with its own address.
    const live = (await sites.resolveCurrent(`${guestSlug}.${ROOT_DOMAIN}`))!;
    expect(live.projectId).toBe(homeId);
    expect(live.siteProjectId).toBe(guestId);
    expect(Object.keys(live.definition.schema!.collections)).toEqual(['menu']);

    await publishAs(homeId, {
      schema: AppSchemaSchema.parse(HOME_SCHEMA),
      settings: DEFAULT_APP_SETTINGS,
      auth: AppAuthSchema.parse(HOME_AUTH),
    });
    expect((await readiness.check(await guestRow())).blocking.join(' ')).not.toMatch(/Publish/);

    // Records changing in the home re-render the dashboard's live pages too.
    const before = (await guestRow()).dataRevision;
    await testApp.app.get(DataRefreshScheduler).changed(homeId);
    expect((await guestRow()).dataRevision).toBe(before + 1);
  });

  it("never follows a link to another account's project", async () => {
    const user = await owner();
    const other = await owner();
    const strangerHome = await home(other.id, 'Someone else');
    const guestId = await project(user.id, 'Dashboard');
    // Written by hand, as no code path would.
    await dataSource.getRepository(ProjectEntity).update(guestId, { dataHomeId: strangerHome });
    expect(await testApp.app.get(AppDbService).dataProjectId(guestId)).toBe(guestId);
    await save(guestId, user.id, {
      'src/pages/Extra.tsx': 'export default function Extra() {\n  return <p>Hi</p>;\n}\n',
    });
    expect((await files(guestId)).has('app/schema.json')).toBe(false);
  });
});
