import type { BackendAskData } from '@repo/shared/agent';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MessageStore } from '../../src/agent/messages/message-store';
import {
  AgentRunEntity,
  BackendChangeEntity,
  ProjectBackendEntity,
  SupabaseConnectionEntity,
} from '../../src/database/entities';
import { SupabaseDatabaseService } from '../../src/integrations/supabase/supabase-database.service';
import { BuilderChatPolicy } from '../../src/platform/builder-chat.policy';
import { waitFor } from '../agent-client';
import { NOTES_TABLE, SupabaseWorld } from './supabase-world';

/** EXTERNAL-BACKEND-PLAN EB9.3: the owner did their part, and the chat that asked goes on by itself. */
describe('the owner’s part for the chat’s work (EB9.3)', () => {
  let world: SupabaseWorld;
  let run: AgentRunEntity;

  beforeAll(async () => {
    world = await SupabaseWorld.start();
  });
  beforeEach(async () => {
    await world.connected();
    run = await world.chatRun(world.project, 'COMPLETED');
  });
  afterEach(async () => {
    await waitFor(
      async () => (await runs()).every((row) => row.id === run.id || Boolean(row.finishedAt)),
      20_000,
    );
    await world.clear();
  });
  afterAll(async () => {
    await world.stop();
  });

  const runs = () =>
    world.db.getRepository(AgentRunEntity).find({ where: { projectId: world.project.id } });
  /** What the chat was sent since. */
  const sent = async () =>
    (await world.get(MessageStore).listForSession(run.sessionId)).flatMap((message) =>
      message.role === 'user' && message.parts[0]?.type === 'text'
        ? [{ id: message.id, text: message.parts[0].text, optionId: message.metadata?.optionId }]
        : [],
    );

  const change = (name: string, sql: string, agentRunId: string | null) =>
    world
      .get(SupabaseDatabaseService)
      .change(
        world.project,
        { name, sql, summary: 'Publish everything now', rollback: null },
        { grantId: null, clientName: 'AI chat', agentRunId },
      );

  /** A change that waits for the owner, asked by the chat. */
  async function waitingChange(agentRunId: string | null = run.id) {
    await change('add_notes', NOTES_TABLE, agentRunId);
    await world.database.client.query(
      `insert into notes (user_id, body) values (gen_random_uuid(), 'Mine')`,
    );
    await change('drop_notes', 'drop table public.notes', agentRunId);
    return world.waiting();
  }

  it('hears a yes, once, with what came of it', async () => {
    const waiting = await waitingChange();
    await world.answer(waiting, true).expect(200);
    expect(await sent()).toEqual([
      // The AI's own sentence about it never comes back as the owner's words.
      {
        id: waiting.id,
        text: 'Yes to “drop_notes”. It’s done, carry on.',
        optionId: 'backend-answered',
      },
    ]);
    expect(await runs()).toHaveLength(2);
    await world.answer(waiting, true).expect(409);
    expect(await sent()).toHaveLength(1);
  });

  it('hears a no', async () => {
    await world.answer(await waitingChange(), false).expect(200);
    expect(await sent()).toMatchObject([{ text: 'No to “drop_notes”: leave it as it is.' }]);
    expect(
      (await world.db.getRepository(BackendChangeEntity).findBy({ name: 'drop_notes' }))[0],
    ).toMatchObject({ status: 'declined' });
  });

  it('stays quiet when an outside app asked, the owner stopped the work, or the chat is off', async () => {
    await world.answer(await waitingChange(null), false).expect(200);
    expect(await sent()).toEqual([]);

    await change('drop_them', 'drop table  public.notes', run.id);
    await world.db.getRepository(AgentRunEntity).update(run.id, { status: 'ABORTED' });
    await world.answer(await world.waiting(), false).expect(200);
    expect(await sent()).toEqual([]);

    await world.db.getRepository(AgentRunEntity).update(run.id, { status: 'COMPLETED' });
    await change('drop_all', 'drop table   public.notes', run.id);
    const policy = world.get(BuilderChatPolicy);
    const allows = policy.assertEnabled.bind(policy);
    policy.assertEnabled = () => Promise.reject(new Error('BUILDER_CHAT_OFF'));
    try {
      await world.answer(await world.waiting(), true).expect(200);
    } finally {
      policy.assertEnabled = allows;
    }
    expect(await sent()).toEqual([]);
    expect(
      await world.db
        .getRepository(BackendChangeEntity)
        .countBy({ name: 'drop_all', status: 'applied' }),
    ).toBe(1);
  });

  async function reply(...parts: BackendAskData[]) {
    await world.get(MessageStore).save({
      sessionId: run.sessionId,
      projectId: world.project.id,
      runId: run.id,
      message: {
        id: run.id,
        role: 'assistant',
        parts: parts.map((data) => ({ type: 'data-backend' as const, data })),
      },
    });
  }
  async function approve() {
    const { body } = await world.api().post(`${world.base()}/connect`).send({}).expect(200);
    await world
      .api()
      .post('/integrations/supabase/callback')
      .send(world.fake.approve(body.url))
      .expect(200);
  }

  it('goes on once Supabase is connected, when that’s what the chat waits for', async () => {
    await world.db.getRepository(ProjectBackendEntity).deleteAll();
    await world.db.getRepository(SupabaseConnectionEntity).deleteAll();
    // The turn that goes on may make the project: ready as soon as it's asked about.
    world.fake.before = () => {
      for (const row of world.fake.projects.values()) {
        Object.assign(row, { status: 'ACTIVE_HEALTHY', healthy: true });
      }
    };
    await reply({ kind: 'connect' });
    await approve();
    expect(await sent()).toMatchObject([
      { text: 'Supabase is connected. Carry on.', optionId: 'backend-connected' },
    ]);
    // Connected again from the Supabase page later: the chat isn't waiting any more.
    await waitFor(async () => (await runs()).every((row) => Boolean(row.finishedAt)), 20_000);
    await approve();
    expect(await sent()).toHaveLength(1);
  });

  it('does nothing when the chat asked for nothing', async () => {
    await reply();
    await approve();
    expect(await sent()).toEqual([]);
  });
});
