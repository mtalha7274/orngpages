import type { PublishReadiness } from '@repo/shared/publish';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProjectBackendEntity, ProjectEntity } from '../../src/database/entities';
import { signedOutOnly } from '../../src/apps/tools/verify-project.tool';
import { SupabaseStepsService } from '../../src/integrations/supabase/supabase-steps.service';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { NOTES_TABLE, SupabaseWorld } from './supabase-world';

const codes = (found: PublishReadiness) => found.warnings.map((row) => row.code);
const VISITOR = '6f1d6d1e-6c0b-4d3a-9b0a-5f6f9f5b2a11';

/** EXTERNAL-BACKEND-PLAN EB4.7: what stops a Supabase project from going live, and what the owner is told first. */
describe('publishing on Supabase (EB4.7)', () => {
  let world: SupabaseWorld;

  beforeAll(async () => {
    world = await SupabaseWorld.start();
  });
  beforeEach(() => world.connected());
  afterEach(() => world.clear());
  afterAll(() => world.stop());

  const readiness = async (): Promise<PublishReadiness> =>
    (await world.api().get(`/projects/${world.project.id}/publish-readiness`).expect(200)).body;
  const sql = (text: string) => world.database.client.query(text);
  const live = () =>
    world.db.getRepository(ProjectEntity).update(world.project.id, { status: 'PUBLISHED' });

  it('lets a well-made backend through and says who can see what', async () => {
    await sql(NOTES_TABLE);
    const found = await readiness();
    expect(found.blocking).toEqual([]);
    expect(found.whoCanSeeWhat).toEqual([
      { table: 'notes', read: 'own', add: 'own', change: 'own', remove: 'own' },
    ]);
    expect(codes(found).filter((code) => code.startsWith('SUPABASE_'))).toEqual([
      'SUPABASE_FREE_PLAN',
    ]);
  });

  it('stops at a table someone opened on Supabase, whoever did it', async () => {
    await sql(NOTES_TABLE);
    await sql('alter table public.notes disable row level security');
    await sql('grant select on public.notes to anon');
    const found = await readiness();
    expect(found.blocking).toEqual([expect.stringContaining('notes has no access rules')]);
    const refused = await world
      .api()
      .post(`/projects/${world.project.id}/deployments`)
      .send({})
      .expect(422);
    expect(refused.body.error).toMatchObject({
      code: 'NOT_READY',
      message: expect.stringContaining('notes'),
    });
  });

  it('stops at rows a stranger really gets, though the rule reads as if it kept them out', async () => {
    await sql(`create function public.is_staff() returns boolean language sql stable as 'select true';
      ${NOTES_TABLE}
      grant select on public.notes to anon;
      create policy "Staff" on public.notes for select to anon, authenticated using (public.is_staff());`);
    expect((await readiness()).blocking).toEqual([]);
    await sql(`insert into public.notes (user_id, body) values ('${VISITOR}', 'secret')`);
    expect((await readiness()).blocking).toEqual([
      expect.stringContaining('Anyone can read notes without signing in'),
    ]);
  });

  it('keeps quiet about what is meant to be public', async () => {
    await sql(`create table public.menu (id int primary key, dish text);
      alter table public.menu enable row level security;
      grant select on public.menu to anon, authenticated;
      create policy "Menu" on public.menu for select using (true);
      insert into public.menu values (1, 'Soup');`);
    const found = await readiness();
    expect(found.blocking).toEqual([]);
    expect(found.whoCanSeeWhat).toMatchObject([{ table: 'menu', read: 'anyone', add: 'nobody' }]);
  });

  it('tells about listable files, the advisor, functions behind their code and open steps', async () => {
    await sql(`insert into storage.buckets (id, name, public) values ('papers', 'papers', false);
      insert into storage.objects (bucket_id, name) values ('papers', 'a.pdf');
      create policy "All" on storage.objects for select to anon using (true);`);
    world.remote.lints = [
      { name: 'auth_users_exposed', title: 'Exposed', level: 'ERROR', detail: 'Emails are shown.' },
      { name: 'rls_disabled_in_public', title: 'RLS', level: 'ERROR', detail: 'Said already.' },
      { name: 'function_search_path_mutable', title: 'Path', level: 'WARN', detail: 'Minor.' },
    ];
    await world.write({
      'supabase/functions/remind/index.ts': 'export default { fetch: () => new Response("ok") };\n',
    });
    await world
      .get(SupabaseStepsService)
      .put(
        world.project.id,
        [{ key: 'twilio-key', title: 'Save your Twilio key', steps: ['Open Twilio'] }],
        'Claude',
      );
    const found = await readiness();
    expect(found.blocking).toEqual([]);
    const said = found.warnings.map((row) => row.message).join('\n');
    expect(said).toContain('private folder “papers”');
    expect(said).toContain('Emails are shown.');
    expect(said).not.toContain('Said already.');
    expect(said).not.toContain('Minor.');
    expect(said).toContain('remind isn’t live on Supabase yet');
    expect(said).toContain('“Save your Twilio key”');
  });

  it('holds a first publish it can’t check, and lets a live site update', async () => {
    world.remote.status = 'INACTIVE';
    world.fake.extra.unshift((call) =>
      call.path.includes('/database/')
        ? new Response(JSON.stringify({ message: 'Project is paused' }), { status: 400 })
        : null,
    );
    const first = await readiness();
    expect(first.blocking).toEqual([expect.stringContaining('paused')]);
    expect(first.whoCanSeeWhat).toBeUndefined();
    await live();
    const later = await readiness();
    expect(later.blocking).toEqual([]);
    expect(codes(later)).toContain('SUPABASE_NOT_CHECKED');
  });

  it('says that nobody checks a Supabase project the owner disconnected', async () => {
    await world.db.getRepository(ProjectBackendEntity).delete({ projectId: world.project.id });
    const found = await readiness();
    expect(found.blocking).toEqual([]);
    expect(codes(found)).toContain('SUPABASE_NOT_CONNECTED');
  });

  it('never asks Supabase for a project on the built-in backend', async () => {
    const other = await world.addProject('Plain');
    const before = world.fake.calls.length;
    const { body } = await world.api().get(`/projects/${other.id}/publish-readiness`).expect(200);
    expect(body.whoCanSeeWhat).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('upabase');
    expect(world.fake.calls.length).toBe(before);
  });

  it('is in run_check, and test_app is a stranger’s test', async () => {
    await sql(NOTES_TABLE);
    const { tokens } = await connect(
      world.testApp.app,
      { id: world.project.userId },
      { allProjects: true, scopes: ['projects:read', 'projects:write'] },
    );
    const ai = await mcpClient(world.testApp.app, tokens.access_token);
    const { body } = await callTool(ai, 'run_check', { projectId: world.project.id });
    expect(body.backend).toMatchObject({
      problems: [],
      warnings: [expect.stringContaining('free plan')],
      whoCanSeeWhat: [{ table: 'notes', read: 'Only the person it belongs to' }],
    });
    await world.db.getRepository(ProjectBackendEntity).delete({ projectId: world.project.id });
    const without = await callTool(ai, 'run_check', { projectId: world.project.id });
    expect(without.body.backend).toBeUndefined();
    await ai.close();

    const text = { actor: 0, op: 'text' as const, value: 'Sign in' };
    const goto = { actor: 0, op: 'goto' as const, target: '/' };
    expect(signedOutOnly({ journeys: [{ steps: [goto, text] }] })).toBeNull();
    const records = { actor: 0, op: 'records' as const, target: 'notes', count: 1 };
    expect(signedOutOnly({ journeys: [{ steps: [goto, records] }] })).toContain('signed-out');
  });
});
