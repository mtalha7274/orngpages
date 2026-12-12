/* oxlint-disable no-await-in-loop -- saves and checks happen in order. */
import type { ProjectRight } from '@repo/shared';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppRecordsService } from '../../src/apps/app-records.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import { DeploymentEntity, ENTITIES, ProjectEntity } from '../../src/database/entities';
import { ProjectAccess } from '../../src/edition/ports';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { FakeTeamAccess } from '../fakes/fake-team-access';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const DEVELOPER: ProjectRight[] = ['view', 'chat', 'edit', 'code'];
const EDITOR: ProjectRight[] = ['view', 'chat', 'edit'];

const SCHEMA = {
  version: 1,
  collections: {
    menu: {
      label: 'Menu',
      kind: 'content',
      titleField: 'name',
      fields: { name: { type: 'text', required: true, max: 80 } },
      rules: { list: 'true', view: 'true', create: 'owner', update: 'owner', delete: 'owner' },
    },
    bookings: {
      label: 'Bookings',
      kind: 'user-data',
      titleField: 'guest',
      fields: { guest: { type: 'text', required: true, max: 40, personal: false } },
      rules: { list: 'owner', view: 'owner', create: 'true', update: 'owner', delete: 'owner' },
    },
  },
};
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * TEAMS-PLAN TM8.3 (§9 S2): a member without `customers` never reaches the owner's customers' live data. Neither by
 * relabelling a collection as content in the draft schema (the published one must agree), nor through the data
 * Undo (listing changes, or undoing one, which answers with the records).
 */
describe("customers' live data and members without the switch (TEAMS-PLAN TM8.3)", () => {
  const access = new FakeTeamAccess();
  let testApp: TestApp;
  let dataSource: DataSource;
  let code: CodeStoreService;
  let records: AppRecordsService;
  let previousApps: string | undefined;
  let ownerId: string;
  let projectId: string;
  const developer = { id: '' };
  const editor = { id: '' };

  const as = (user: { id: string }) => authedAgent(testApp.app, user);
  const saveSchema = async (userId: string, schema: unknown) => {
    const result = await code.applyEdits(
      projectId,
      userId,
      [{ kind: 'write', path: 'app/schema.json', content: json(schema) }],
      { source: 'OWNER', summary: 'Data setup' },
    );
    if (!result.ok)
      throw new Error(`save failed: ${result.message} ${JSON.stringify(result.diagnostics)}`);
  };

  beforeAll(async () => {
    previousApps = process.env.INTERACTIVE_APPS_ENABLED;
    process.env.INTERACTIVE_APPS_ENABLED = 'true';
    testApp = await createTestApp({ overrides: [[ProjectAccess, access]] });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    access.dataSource = dataSource;
    await resetState(dataSource);
    code = testApp.app.get(CodeStoreService);
    records = testApp.app.get(AppRecordsService);

    ownerId = (await userFactory(dataSource)({ emailVerifiedAt: new Date() })).id;
    await planFactory(dataSource)(ownerId, 'pro');
    projectId = (await projectFactory(dataSource)({ userId: ownerId })).id;
    await code.ensureCode(projectId);
    const auth = await code.applyEdits(
      projectId,
      ownerId,
      [
        { kind: 'write', path: 'app/schema.json', content: json(SCHEMA) },
        {
          kind: 'write',
          path: 'app/auth.json',
          content: json({ version: 1, signup: 'open', roles: ['member'], defaultRole: 'member' }),
        },
      ],
      { source: 'OWNER', summary: 'Data setup' },
    );
    if (!auth.ok) throw new Error(`save failed: ${auth.message}`);
    // What the live site runs with: the same setup, published.
    const deployment = await dataSource.getRepository(DeploymentEntity).save(
      dataSource.getRepository(DeploymentEntity).create({
        id: uuidv7(),
        projectId,
        status: 'LIVE',
        contentVersion: 1,
        snapshot: {} as DeploymentEntity['snapshot'],
        appDefinition: { schema: SCHEMA } as unknown as DeploymentEntity['appDefinition'],
        triggeredBy: 'OWNER',
        liveAt: new Date(),
      }),
    );
    await dataSource
      .getRepository(ProjectEntity)
      .update(projectId, { activeDeploymentId: deployment.id, status: 'PUBLISHED' });

    await records.create(projectId, ownerId, 'menu', [{ name: 'Pancakes' }], { source: 'OWNER' });
    await records.create(projectId, ownerId, 'bookings', [{ guest: 'Ana Visitor' }], {
      source: 'OWNER',
    });

    developer.id = (await userFactory(dataSource)()).id;
    editor.id = (await userFactory(dataSource)()).id;
    access.shares.set(`${projectId}:${developer.id}`, new Set(DEVELOPER));
    access.shares.set(`${projectId}:${editor.id}`, new Set(EDITOR));
  }, 120_000);

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
    if (previousApps === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previousApps;
  });

  it("reads the owner's live content, not the customers' data", async () => {
    const menu = await as(editor)
      .get(`/api/v1/projects/${projectId}/app/records/menu?env=live`)
      .expect(200);
    expect(menu.body.records.map((record: { name: string }) => record.name)).toEqual(['Pancakes']);
    const bookings = await as(editor).get(
      `/api/v1/projects/${projectId}/app/records/bookings?env=live`,
    );
    expect(bookings.status).toBe(403);
    expect(bookings.body.error).toMatchObject({ code: 'PROJECT_RIGHT' });
  });

  it('a Developer relabelling bookings as content in the draft still gets nothing', async () => {
    const relabelled = structuredClone(SCHEMA);
    relabelled.collections.bookings.kind = 'content';
    relabelled.collections.bookings.rules = {
      list: 'true',
      view: 'true',
      create: 'owner',
      update: 'owner',
      delete: 'owner',
    };
    await saveSchema(developer.id, relabelled);
    try {
      const bookings = await as(developer).get(
        `/api/v1/projects/${projectId}/app/records/bookings?env=live`,
      );
      expect(bookings.status).toBe(403);
      expect(JSON.stringify(bookings.body)).not.toContain('Ana Visitor');
    } finally {
      await saveSchema(ownerId, SCHEMA);
    }
  });

  it("hides changes to customers' data from the Undo list, and refuses undoing one", async () => {
    const booking = (await records.list(projectId, 'bookings')).records[0]!;
    const changed = await records.update(
      projectId,
      'bookings',
      [{ id: booking.id, values: { guest: 'Ana Renamed' } }],
      { source: 'OWNER', userId: ownerId },
    );
    const listed = await as(editor).get(`/api/v1/projects/${projectId}/app/changes`).expect(200);
    const ids = (listed.body as { changeSetId: string; summary: string }[]).map(
      (set) => set.changeSetId,
    );
    expect(ids).not.toContain(changed.changeSetId);
    // The owner still sees it.
    const own = await as({ id: ownerId })
      .get(`/api/v1/projects/${projectId}/app/changes`)
      .expect(200);
    expect((own.body as { changeSetId: string }[]).map((set) => set.changeSetId)).toContain(
      changed.changeSetId,
    );

    const undo = await as(editor).post(
      `/api/v1/projects/${projectId}/app/changes/${changed.changeSetId}/revert`,
    );
    expect(undo.status).toBe(403);
    expect(undo.body.error).toMatchObject({ code: 'PROJECT_RIGHT' });
    expect(JSON.stringify(undo.body)).not.toContain('Ana');
    expect((await records.list(projectId, 'bookings')).records[0]!.guest).toBe('Ana Renamed');

    // A change to the owner's content is theirs to undo.
    const dish = (await records.list(projectId, 'menu')).records[0]!;
    const renamed = await records.update(
      projectId,
      'menu',
      [{ id: dish.id, values: { name: 'Waffles' } }],
      { source: 'OWNER', userId: ownerId },
    );
    await as(editor)
      .post(`/api/v1/projects/${projectId}/app/changes/${renamed.changeSetId}/revert`)
      .expect(200);
    expect((await records.list(projectId, 'menu')).records[0]!.name).toBe('Pancakes');

    // With the switch on, the change to bookings can be undone.
    access.shares.set(`${projectId}:${editor.id}`, new Set([...EDITOR, 'customers']));
    await as(editor)
      .post(`/api/v1/projects/${projectId}/app/changes/${changed.changeSetId}/revert`)
      .expect(200);
    access.shares.set(`${projectId}:${editor.id}`, new Set(EDITOR));
  });

  it('shows only the owner the other projects this one could use the data of', async () => {
    const other = await projectFactory(dataSource)({ userId: ownerId, name: 'Secret client' });
    await code.ensureCode(other.id);
    const saved = await code.applyEdits(
      other.id,
      ownerId,
      [
        {
          kind: 'write',
          path: 'app/schema.json',
          content: json({ version: 1, collections: { menu: SCHEMA.collections.menu } }),
        },
      ],
      { source: 'OWNER', summary: 'Data setup' },
    );
    if (!saved.ok) throw new Error(`save failed: ${saved.message}`);

    const owner = await as({ id: ownerId })
      .get(`/api/v1/projects/${projectId}/data-home`)
      .expect(200);
    expect(owner.body.candidates.map((row: { name: string }) => row.name)).toContain(
      'Secret client',
    );
    const member = await as(developer).get(`/api/v1/projects/${projectId}/data-home`).expect(200);
    expect(member.body.candidates).toEqual([]);
  });
});
