import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeStoreService } from '../../src/code/code-store.service';
import {
  BackendChangeEntity,
  ENTITIES,
  McpClientEntity,
  McpGrantEntity,
  ProjectBackendEntity,
  ProjectEntity,
  ProjectLogEntryEntity,
  SupabaseConnectionEntity,
  UserEntity,
} from '../../src/database/entities';
import { FakeSupabaseDatabase } from '../../src/integrations/supabase/fake-supabase-database.test-helper';
import { FakeSupabase } from '../../src/integrations/supabase/fake-supabase.test-helper';
import { SUPABASE_API } from '../../src/integrations/supabase/supabase-api';
import {
  BackendNotReady,
  ChangeRefused,
  SupabaseChangesService,
} from '../../src/integrations/supabase/supabase-changes.service';
import { SupabaseDatabaseService } from '../../src/integrations/supabase/supabase-database.service';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';
import { signUpVerified } from './sign-up';

const NOTES = `create table public.notes (id bigint generated always as identity primary key, user_id uuid not null default auth.uid(), body text);
alter table public.notes enable row level security;
grant select, insert, update, delete on public.notes to authenticated;
create policy "Own notes" on public.notes for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);`;

/**
 * EXTERNAL-BACKEND-PLAN EB4.2, EB4.3: a change to an owner's database from the AI's call to the yes, against the real
 * api and a real Postgres standing in for the Supabase project.
 */
describe('Supabase: changing the database (EB4.2, EB4.3)', () => {
  let testApp: TestApp;
  let db: DataSource;
  let fake: FakeSupabase;
  let supabase: FakeSupabaseDatabase;
  let database: SupabaseDatabaseService;
  let changes: SupabaseChangesService;
  let token: string;
  let project: ProjectEntity;
  let writer: { grantId: string; clientName: string };
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    const app = new FakeSupabase();
    testApp = await createTestApp({
      env: {
        SUPABASE_BACKEND_ENABLED: 'true',
        SUPABASE_OAUTH_CLIENT_ID: app.clientId,
        SUPABASE_OAUTH_CLIENT_SECRET: app.clientSecret,
      },
    });
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    database = testApp.app.get(SupabaseDatabaseService, { strict: false });
    changes = testApp.app.get(SupabaseChangesService, { strict: false });
  });

  beforeEach(async () => {
    fake = new FakeSupabase();
    supabase = await FakeSupabaseDatabase.create(process.env.DATABASE_URL!);
    supabase.attach(fake);
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      new URL(input instanceof Request ? input.url : input).origin === SUPABASE_API
        ? fake.fetch(input, init)
        : realFetch(input, init),
    );
    const email = 'owner@example.com';
    ({ accessToken: token } = await signUpVerified(testApp, email));
    await db.getRepository(UserEntity).update({ email }, { features: ['supabase'] });
    const created = await api().post('/projects').send({ name: 'Notes' });
    project = await db.getRepository(ProjectEntity).findOneByOrFail({
      id: (created.body.id ?? created.body.project?.id) as string,
    });
    await connect();
    writer = await connectAi();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await supabase.destroy();
    await resetState(db);
  });

  afterAll(async () => {
    await db.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  function api(bearer = token) {
    const server = testApp.app.getHttpServer();
    const send = (method: 'get' | 'post' | 'delete') => (path: string) =>
      request(server)[method](`/api/v1${path}`).set('Authorization', `Bearer ${bearer}`);
    return { get: send('get'), post: send('post'), delete: send('delete') };
  }

  const base = () => `/projects/${project.id}/backend`;

  async function connect(): Promise<void> {
    const { body } = await api().post(`${base()}/connect`).send({}).expect(200);
    await api().post('/integrations/supabase/callback').send(fake.approve(body.url)).expect(200);
    const connection = await db.getRepository(SupabaseConnectionEntity).findOneByOrFail({});
    const { ref } = fake.addProject({ name: 'Notes' });
    await api()
      .post(base())
      .send({ mode: 'existing', connectionId: connection.id, ref })
      .expect(200);
    expect(await db.getRepository(ProjectBackendEntity).findOneByOrFail({})).toMatchObject({
      status: 'ready',
    });
  }

  async function connectAi() {
    const client = await db.manager.save(
      db.manager.create(McpClientEntity, {
        clientId: randomUUID(),
        kind: 'dcr',
        name: 'Claude',
        redirectUris: ['https://claude.ai/callback'],
      }),
    );
    const grant = await db.manager.save(
      db.manager.create(McpGrantEntity, {
        userId: project.userId,
        clientId: client.id,
        scopes: ['projects:write'],
        allProjects: true,
      }),
    );
    return { grantId: grant.id, clientName: 'Claude' };
  }

  const change = (sql: string, name = 'add_notes', summary = 'Notes people keep') =>
    database.change(project, { name, summary, sql, rollback: null }, writer);

  const files = () => testApp.app.get(CodeStoreService, { strict: false }).readFiles(project.id);

  async function waiting() {
    const { body } = await api().get(`${base()}/changes`).expect(200);
    return body.changes.find((row: { status: string }) => row.status === 'waiting');
  }

  const answer = (row: { id: string; sha256: string }, approve: boolean) =>
    api().post(`${base()}/changes/${row.id}/answer`).send({ approve, sha256: row.sha256 });

  /** As if nobody looked at it for a while. */
  const age = (minutes: number) =>
    db.query(
      `UPDATE backend_changes SET "updatedAt" = now() - interval '${minutes} minutes', "createdAt" = now() - interval '${minutes} minutes'`,
    );

  it('runs a safe change at once and keeps it in the project, with the types', async () => {
    const result = await change(NOTES);
    expect(result.change).toMatchObject({ status: 'applied', saved: true, risks: [] });
    expect(result.access).toEqual([
      { table: 'notes', read: 'own', add: 'own', change: 'own', remove: 'own' },
    ]);
    expect(result.problems).toEqual([]);
    const now = await files();
    const [version] = supabase.migrations;
    expect(now.get(`supabase/migrations/${version!.version}_add_notes.sql`)).toBe(`${NOTES}\n`);
    expect(now.get('src/lib/database.types.ts')).toContain('notes:');
    // The check of ours that ran with it isn't the owner's to keep.
    expect(version!.query).toContain('orngpages_open_tables');
  });

  it('runs the same change once, however often it is sent', async () => {
    const sql = `${NOTES}\ninsert into public.notes (user_id, body) values ('${randomUUID()}', 'a')`;
    const first = await change(sql);
    const [second, third] = await Promise.all([change(sql), change(sql)]);
    expect([second.change.id, third.change.id]).toEqual([first.change.id, first.change.id]);
    expect(supabase.migrations).toHaveLength(1);
  });

  it('refuses a table without rules before anything reaches Supabase', async () => {
    await expect(change('create table public.a (id int)')).rejects.toThrow(ChangeRefused);
    await expect(change('create table public.a (id int)')).rejects.toThrow(/row level security/);
    expect(fake.count('POST', /migrations/)).toBe(0);
    expect(await db.getRepository(BackendChangeEntity).count()).toBe(0);
  });

  it('says what Postgres said when a change fails, and lets it be sent again', async () => {
    const bad = 'alter table public.nothing add column a int';
    const first = await change(bad);
    expect(first.change.status).toBe('failed');
    expect(first.change.error).toMatch(/nothing was changed.*does not exist/);
    const again = await change(bad);
    expect(again.change.id).not.toBe(first.change.id);
  });

  it('asks the owner about a risky change, with the rows at stake, and runs it on a yes', async () => {
    await change(NOTES);
    await supabase.client.query(
      `insert into public.notes (user_id, body) select gen_random_uuid(), 'x' from generate_series(1, 214)`,
    );
    const asked = await change('drop table public.notes', 'drop_notes', 'Remove the notes');
    expect(asked.change).toMatchObject({
      status: 'waiting',
      risks: ['Deletes the table notes and everything in it. It has 214 rows now.'],
    });
    // Sent again while it waits: one question, not two.
    expect((await change('drop table public.notes', 'drop_notes')).change.id).toBe(asked.change.id);
    const cards = await db.getRepository(ProjectLogEntryEntity).findBy({ kind: 'CARD' });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.data).toMatchObject({ card: 'approval', changeId: asked.change.id });

    const { body } = await answer(await waiting(), true).expect(200);
    expect(body).toMatchObject({ status: 'applied', error: null });
    const { rows } = await supabase.client.query(`select to_regclass('public.notes') as gone`);
    expect(rows[0].gone).toBeNull();
    // The AI hears it in its next result.
    const said = await db.getRepository(ProjectLogEntryEntity).findOneByOrFail({ kind: 'ANSWER' });
    expect(said).toMatchObject({ author: 'OWNER', text: 'Yes: Remove the notes\n\nIt’s done.' });
    await answer(body, true).expect(409);
  });

  it('changes nothing on a no, and does not ask the same thing again', async () => {
    await change(NOTES);
    await change('delete from public.notes', 'clear_notes', 'Empty the notes');
    const { body } = await answer(await waiting(), false).expect(200);
    expect(body.status).toBe('declined');
    expect((await change('delete from public.notes', 'clear_notes')).change.status).toBe(
      'declined',
    );
    expect(supabase.migrations).toHaveLength(1);
  });

  it('takes a yes only for what was shown, from the owner', async () => {
    await change(NOTES);
    await change('truncate public.notes', 'clear_notes');
    const row = await waiting();
    await answer({ ...row, sha256: 'a'.repeat(64) }, true).expect(409);
    const { accessToken: stranger } = await signUpVerified(testApp, 'stranger@example.com');
    await api(stranger)
      .post(`${base()}/changes/${row.id}/answer`)
      .send({ approve: true, sha256: row.sha256 })
      .expect(404);
    expect(supabase.migrations).toHaveLength(1);
  });

  it('does not run a yes when the table changed since it was asked', async () => {
    await change(NOTES);
    await change('alter table public.notes drop column body', 'drop_body', 'Drop the text');
    await supabase.client.query('alter table public.notes add column title text');
    const { body } = await answer(await waiting(), true).expect(200);
    expect(body).toMatchObject({ status: 'expired' });
    expect(body.error).toMatch(/changed since/);
    // It can be asked again, about the table as it is now.
    const again = await change('alter table public.notes drop column body', 'drop_body');
    expect(again.change.status).toBe('waiting');
  });

  it('ends a question nobody answered in a day', async () => {
    await change(NOTES);
    await change('truncate public.notes', 'clear_notes');
    const row = await waiting();
    await db.query(
      `UPDATE backend_changes SET "expiresAt" = now() - interval '1 minute' WHERE status = 'waiting'`,
    );
    await answer(row, true).expect(409);
    await changes.settle();
    const saved = await db.getRepository(BackendChangeEntity).findOneByOrFail({ id: row.id });
    expect(saved.status).toBe('expired');
    const card = await db.getRepository(ProjectLogEntryEntity).findOneByOrFail({ kind: 'CARD' });
    expect(card.data.answer).toBe('expired');
  });

  it('runs once when Supabase’s answer is lost, and the job finishes one it never heard about', async () => {
    supabase.loseNextAnswer = true;
    const retried = await change(NOTES);
    expect(retried.change.status).toBe('applied');
    expect(supabase.migrations).toHaveLength(1);

    // Both answers lost: we can't tell yet.
    let lose = 2;
    fake.before = async (call) => {
      if (call.method !== 'POST' || !call.path.endsWith('/migrations') || lose === 0) return;
      lose -= 1;
      const { query, name } = call.body as { query: string; name: string };
      await supabase.migrate(query, name, call.headers.get('idempotency-key')!);
      fake.next.push(new Response('{}', { status: 502 }));
    };
    const unsure = await change('alter table public.notes add column at date', 'add_date');
    expect(unsure.change.status).toBe('running');
    await age(10);
    await changes.settle();
    const row = await db.getRepository(BackendChangeEntity).findOneByOrFail({ name: 'add_date' });
    expect(row).toMatchObject({ status: 'applied', saved: true });
    expect(
      [...(await files()).keys()].filter((path) => path.endsWith('_add_date.sql')),
    ).toHaveLength(1);
  });

  it('says so when a change never reached Supabase', async () => {
    fake.before = (call) => {
      if (call.method === 'POST' && call.path.endsWith('/migrations')) {
        fake.next.push(new Response('{}', { status: 502 }));
      }
    };
    expect((await change(NOTES)).change.status).toBe('running');
    await age(10);
    await changes.settle();
    const row = await db.getRepository(BackendChangeEntity).findOneByOrFail({});
    expect(row).toMatchObject({ status: 'failed', error: 'Supabase didn’t run it.' });
  });

  it('works only while connected, and ends open questions on a disconnect', async () => {
    await change(NOTES);
    await change('truncate public.notes', 'clear_notes');
    await api().delete(base()).expect(204);
    const row = await db
      .getRepository(BackendChangeEntity)
      .findOneByOrFail({ name: 'clear_notes' });
    expect(row.status).toBe('expired');
    await expect(change(NOTES, 'other')).rejects.toThrow(BackendNotReady);
    // What ran stays as files: it's the owner's work.
    expect([...(await files()).keys()].some((path) => path.endsWith('_add_notes.sql'))).toBe(true);
  });
});
