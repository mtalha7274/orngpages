import type { UIMessageChunk } from 'ai';
import type { BackendAskData } from '@repo/shared/agent';
import type { ProjectRight } from '@repo/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MessageStore } from '../../src/agent/messages/message-store';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  AgentRunEntity,
  BackendChangeEntity,
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
  UserEntity,
} from '../../src/database/entities';
import { ProjectAccess } from '../../src/edition/ports';
import { AgentClient, dataParts, toolNames, waitFor } from '../agent-client';
import { FakeTeamAccess } from '../fakes/fake-team-access';
import { signUpVerified } from './sign-up';
import { NOTES_TABLE, SupabaseWorld } from './supabase-world';

const PAGE = `import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function Notes() {
  const [notes, setNotes] = useState<string[] | null>(null);
  useEffect(() => {
    void supabase.from('notes').select('body').then(({ data }) => setNotes((data ?? []).map((row) => row.body ?? '')));
  }, []);
  return (
    <main>
      <h1>Your notes</h1>
      {notes === null ? <p>Loading</p> : notes.map((note) => <p key={note}>{note}</p>)}
    </main>
  );
}
`;
const COUNT = `export default {
  fetch: async (_req: Request) => Response.json({ notes: 1 }),
};
`;
const ASK = 'Build a notes app where people sign in and save their own notes';
const NEEDS = JSON.stringify([
  {
    id: 'own-notes',
    description: 'People sign in and save their own notes',
    evidence: 'people sign in and save their own notes',
    capabilities: ['accounts', 'data'],
    essential: true,
  },
]);
const ADD_NOTES = {
  name: 'change_database',
  arguments: { name: 'add_notes', summary: 'Each person’s notes', sql: NOTES_TABLE },
};

const texts = (chunks: UIMessageChunk[]) =>
  chunks.flatMap((chunk) => (chunk.type === 'text-delta' ? [chunk.delta] : [])).join('');
const asks = (chunks: UIMessageChunk[]) => dataParts<BackendAskData>(chunks, 'data-backend');

/** EXTERNAL-BACKEND-PLAN EB9: whole turns of our own chat on the owner's Supabase, with a scripted model. */
describe('our own chat builds on the owner’s Supabase (EB9)', () => {
  let world: SupabaseWorld;
  let project: ProjectEntity;
  let client: AgentClient;
  let sessionId: string;
  const team = new FakeTeamAccess();

  beforeAll(async () => {
    world = await SupabaseWorld.start({}, [], [[ProjectAccess, team]]);
    team.dataSource = world.db;
    const config = world.get(AppConfigService);
    config.get('core').INTERACTIVE_APPS_ENABLED = true;
    config.get('ai').AI_PLANNER = false;
  });
  beforeEach(async () => {
    await world.connected();
    world.testApp.models.clear();
    project = world.project;
    await use();
  });
  afterEach(async () => {
    await quiet();
    team.shares.clear();
    await world.clear();
  });
  afterAll(async () => {
    await world.stop();
  });

  const models = () => world.testApp.models;
  const runs = () => world.db.getRepository(AgentRunEntity).findBy({ projectId: project.id });
  const quiet = () =>
    waitFor(async () => (await runs()).every((row) => Boolean(row.finishedAt)), 30_000);
  const files = async () => {
    world.project = project;
    return world.files();
  };
  async function use(token = world.token) {
    client = new AgentClient(world.testApp.app.getHttpServer(), token, project.id);
    sessionId = (await client.createSession()).id;
  }
  /** A project of an owner who never heard of Supabase, with our own backend off (EB8) or on. */
  async function fresh(builtIn = false) {
    await world.db.getRepository(ProjectBackendEntity).deleteAll();
    await world.db.getRepository(SupabaseConnectionEntity).deleteAll();
    if (!builtIn) {
      await world.db
        .getRepository(UserEntity)
        .update({ id: project.userId }, { featuresOff: ['builtInBackend'] });
    }
    project = await world.addProject('Jotter');
    await use();
  }
  async function turn(text: string, optionId?: string) {
    const { runId } = await client.submit(sessionId, text, { optionId });
    const chunks = await client.readStream(sessionId, runId!);
    await quiet();
    return chunks;
  }
  /** What the chat said last, as a reload reads it. */
  const lastReply = async () =>
    (await world.get(MessageStore).listForSession(sessionId)).findLast(
      (message) => message.role === 'assistant',
    )!;
  /** Supabase has a new project ready as soon as it's asked about. */
  function readyAtOnce() {
    world.fake.before = () => {
      for (const row of world.fake.projects.values()) {
        Object.assign(row, { status: 'ACTIVE_HEALTHY', healthy: true });
        if (row.name !== 'Notes') world.remote = row;
      }
    };
  }
  async function approve() {
    const { body } = await world
      .api()
      .post(`${world.base(project)}/connect`)
      .send({})
      .expect(200);
    await world
      .api()
      .post('/integrations/supabase/callback')
      .send(world.fake.approve(body.url))
      .expect(200);
  }

  it('asks for Supabase, and once it’s connected builds the tables, a function and the page by itself', async () => {
    await fresh();
    readyAtOnce();
    models().requirementsText = NEEDS;
    const asked = await turn(ASK);
    // By code: no model call, and nothing built that couldn't work.
    expect(models().chatCalls).toBe(0);
    expect(asks(asked)).toMatchObject([{ kind: 'connect' }]);
    expect(texts(asked)).toContain('sign-in for your visitors and saving what they add');
    expect((await lastReply()).parts.map((part) => part.type)).toContain('data-backend');

    models().enqueueToolCalls([ADD_NOTES]);
    const site = JSON.parse((await files()).get('site.json')!);
    site.pages[0].render = 'app';
    models().enqueueToolCalls([
      {
        name: 'write_files',
        arguments: {
          summary: 'The notes screen and its count',
          files: [
            { path: 'site.json', content: JSON.stringify(site) },
            { path: 'src/pages/Home.tsx', content: PAGE },
            { path: 'supabase/functions/count-notes/index.ts', content: COUNT },
          ],
        },
      },
    ]);
    models().enqueueToolCalls([
      {
        name: 'deploy_function',
        arguments: { name: 'count-notes', summary: 'Counts the notes', access: 'signed-in' },
      },
    ]);
    for (let i = 0; i < 6; i++) models().enqueueText('Your notes app is ready.');
    await approve();
    await waitFor(async () => (await runs()).length === 2);
    await quiet();

    const prompt = JSON.stringify(models().prompts[0]);
    expect(prompt).toContain(ASK);
    expect(prompt).toContain("is its owner's own Supabase, connected and ready");
    expect(prompt).not.toContain('app/schema.json` defines');
    const reply = await lastReply();
    expect(JSON.stringify(reply)).not.toContain('PROJECT_BUSY');
    const changes = await world.db
      .getRepository(BackendChangeEntity)
      .find({ order: { createdAt: 'ASC' } });
    expect(changes).toMatchObject([
      { kind: 'migration', status: 'applied', clientName: 'AI chat' },
      { kind: 'function', status: 'applied', clientName: 'AI chat' },
    ]);
    const saved = await files();
    // The screen the model wrote after the migration, over the version the migration saved.
    expect(saved.get('src/pages/Home.tsx')).toContain('<h1>Your notes</h1>');
    expect([...saved.keys()].join('\n')).toMatch(/supabase\/migrations\/\d+_add_notes\.sql/);
    expect(world.remote.functions).toMatchObject([{ slug: 'count-notes', verify_jwt: true }]);
    expect(saved.has('app/schema.json')).toBe(false);
    expect(saved.has('app/seed.json')).toBe(false);
  }, 120_000);

  it('goes on after a change the owner has to agree to, whatever they answer', async () => {
    models().enqueueToolCalls([ADD_NOTES]);
    for (let i = 0; i < 3; i++) models().enqueueText('There is a table now.');
    await turn('Use Supabase to save notes');
    world.remote = [...world.fake.projects.values()][0]!;
    await world.database.client.query(
      `insert into notes (user_id, body) values (gen_random_uuid(), 'Mine')`,
    );
    models().clear();
    models().enqueueToolCalls([
      {
        name: 'change_database',
        arguments: {
          name: 'drop_notes',
          summary: 'Remove the notes',
          sql: 'drop table public.notes',
        },
      },
    ]);
    for (let i = 0; i < 3; i++) models().enqueueText('The rest is done.');
    const waited = await turn('Remove the notes table from the database');
    expect(asks(waited)).toMatchObject([{ kind: 'change' }]);

    // Typed in the chat, a yes is only a message.
    models().clear();
    for (let i = 0; i < 3; i++) models().enqueueText('Answer on the card above.');
    await turn('yes');
    const waiting = await world.waiting();
    expect(waiting).toMatchObject({ name: 'drop_notes', status: 'waiting' });

    models().clear();
    for (let i = 0; i < 3; i++)
      models().enqueueText('It is gone, and the page no longer lists it.');
    const before = (await runs()).length;
    await world.answer(waiting, true).expect(200);
    await waitFor(async () => (await runs()).length === before + 1);
    await quiet();
    expect(models().chatCalls).toBeGreaterThan(0);
    expect(JSON.stringify(models().prompts[0])).toContain('Yes to “drop_notes”');
  }, 120_000);

  it('asks before Supabase bills anything, and takes no for an answer', async () => {
    await world.db.getRepository(ProjectBackendEntity).deleteAll();
    world.fake.organizations[0]!.plan = 'pro';
    project = await world.addProject('Jotter');
    await world.db
      .getRepository(UserEntity)
      .update({ id: project.userId }, { featuresOff: ['builtInBackend'] });
    await use();
    models().requirementsText = NEEDS;
    const asked = await turn(ASK);
    const [question] = dataParts<{ options: { id: string }[] }>(asked, 'data-options');
    expect(question?.options.map((option) => option.id)).toEqual([
      'backend-cost-yes',
      'backend-cost-no',
    ]);
    expect(world.fake.count('POST', '/v1/projects')).toBe(0);
    expect(texts(await turn('Not now', 'backend-cost-no'))).toContain('nothing was changed');
    expect(world.fake.count('POST', '/v1/projects')).toBe(0);
    expect(models().chatCalls).toBe(0);

    readyAtOnce();
    models().enqueueToolCalls([ADD_NOTES]);
    for (let i = 0; i < 6; i++) models().enqueueText('Your notes app is ready.');
    await turn('Connect Supabase');
    await turn('Yes, make it', 'backend-cost-yes');
    expect(world.fake.count('POST', '/v1/projects')).toBe(1);
    expect(await world.db.getRepository(BackendChangeEntity).count()).toBe(1);
  }, 120_000);

  it('never takes a tap on the model’s own question for a yes to a bill', async () => {
    await world.db.getRepository(ProjectBackendEntity).deleteAll();
    world.fake.organizations[0]!.plan = 'pro';
    project = await world.addProject('Jotter');
    await world.db
      .getRepository(ProjectEntity)
      .update(project.id, { intakeCompletedAt: new Date(), firstBuildCompletedAt: new Date() });
    await use();
    models().enqueueToolCalls([
      {
        name: 'present_options',
        arguments: {
          question: 'Pick a colour',
          options: [
            { id: 'backend-cost-yes', label: 'Blue' },
            { id: 'red', label: 'Red' },
          ],
        },
      },
    ]);
    const asked = await turn('Show me two colour options for the header');
    const [colours] = dataParts<{ options: { id: string }[] }>(asked, 'data-options');
    expect(colours?.options.map((option) => option.id)).toEqual(['choice-1', 'red']);

    // Whatever the browser sends: the question before it wasn't ours, so nothing is agreed to.
    for (let i = 0; i < 3; i++) models().enqueueText('Blue it is.');
    await turn('Blue', 'backend-cost-yes');
    expect(world.fake.count('POST', '/v1/projects')).toBe(0);
  }, 120_000);

  it('a member hears who can connect it, and gets no button', async () => {
    await fresh();
    const { accessToken } = await signUpVerified(world.testApp, 'member@example.com');
    const member = await world.db
      .getRepository(UserEntity)
      .findOneByOrFail({ email: 'member@example.com' });
    team.shares.set(
      `${project.id}:${member.id}`,
      new Set<ProjectRight>(['view', 'edit', 'chat', 'code', 'publish', 'secrets']),
    );
    await use(accessToken);
    models().requirementsText = NEEDS;
    const asked = await turn(ASK);
    expect(texts(asked)).toContain('The project’s owner connects it once');
    expect(models().chatCalls).toBe(0);
    expect(world.fake.count('POST', '/v1/projects')).toBe(0);
  }, 120_000);

  it('says plainly what it can’t make where neither backend is on, and fakes nothing', async () => {
    await fresh();
    await world.db.getRepository(UserEntity).update({ id: project.userId }, { features: [] });
    models().requirementsText = NEEDS;
    for (let i = 0; i < 4; i++) models().enqueueText('Built.');
    const asked = await turn(ASK);
    expect(asks(asked)).toEqual([]);
    expect(texts(asked)).not.toContain('Supabase');
    expect(dataParts(asked, 'data-options')).toHaveLength(1);
    expect(models().chatCalls).toBe(0);
  }, 120_000);

  it('keeps our own backend the default where both are on', async () => {
    await fresh(true);
    models().requirementsText = NEEDS;
    for (let i = 0; i < 6; i++) models().enqueueText('Built.');
    const built = await turn(ASK);
    expect(asks(built)).toEqual([]);
    expect(toolNames(built)).not.toContain('create_backend');
    expect(models().chatCalls).toBeGreaterThan(0);
    expect(JSON.stringify(models().prompts[0])).not.toContain('Supabase, connected');
  }, 120_000);
});
