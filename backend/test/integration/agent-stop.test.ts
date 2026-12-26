import type { UIMessageChunk } from 'ai';
import { uuidv7 } from 'uuidv7';
import { describe, expect, it, vi } from 'vitest';
import { MessageStore } from '../../src/agent/messages/message-store';
import { RunAbortService } from '../../src/agent/runs/run-abort.service';
import { RunHolds } from '../../src/agent/runs/run-holds';
import { RunService } from '../../src/agent/runs/run.service';
import { RunWatchdogService } from '../../src/agent/runs/run-watchdog.service';
import { ToolRegistry } from '../../src/chat/tools/tool-registry.service';
import {
  AgentCompactionEntity,
  AgentMessageEntity,
  AgentRunEntity,
  CodeVersionEntity,
  CreditLedgerEntity,
} from '../../src/database/entities';
import { Credits } from '../../src/edition/ports';
import { toolNames, waitFor } from '../agent-client';
import { agentWorld } from '../agent-world';
import { HOSTED_TESTS } from '../edition';

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const theme = (primary: string) => ({
  name: 'update_theme',
  arguments: { theme: { colors: { primary } }, reason: 'the owner asked' },
});

/** Stop, a dead or silent worker, and the credits a run holds. The worker is in-process, the model scripted. */
describe('stopping and losing a run', () => {
  const world = agentWorld();
  const get = <T>(token: abstract new (...args: never[]) => T): T =>
    world.testApp.app.get<T>(token, { strict: false });
  const runs = () => world.dataSource.getRepository(AgentRunEntity);
  /** What a run's hold moved in all: 0 once it's given back (the hosted product; the core holds nothing). */
  const held = async (runId: string) =>
    (await world.dataSource.getRepository(CreditLedgerEntity).find({ where: { runId } })).reduce(
      (sum, row) => sum + row.delta,
      0,
    );

  it('ends at once when stopped before a worker took it: no model call, nothing charged', async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    await world.queue().pause();
    const sent = await client.submit(session.id, 'Make the site blue');
    await client.abort(sent.runId!);
    expect((await world.run(sent.runId!))?.status).toBe('ABORTED');
    await world.queue().resume();
    await waitFor(async () => (await world.queue().getWaitingCount()) === 0);
    expect(world.testApp.models.chatCalls).toBe(0);
    expect(await world.run(sent.runId!)).toMatchObject({ status: 'ABORTED', creditStatus: null });
  });

  it('remembers a Stop that no worker heard yet', async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    await world.queue().pause();
    const sent = await client.submit(session.id, 'Make the site blue');
    await get(RunAbortService).requestAbort(sent.runId!);
    await world.queue().resume();
    await world.status(sent.runId!, 'ABORTED');
    expect(world.testApp.models.chatCalls).toBe(0);
    // Per run: the next message works.
    world.testApp.models.enqueueText('Hello.');
    const next = await client.submit(session.id, 'What can you do?');
    await world.status(next.runId!, 'COMPLETED');
  });

  it('saves nothing more once stopped, and waits for the change already being saved', async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    const tool = get(ToolRegistry)
      .list()
      .find((candidate) => candidate.name === 'update_theme')!;
    const original = tool.execute.bind(tool);
    let letSave!: () => void;
    const gate = new Promise<void>((resolve) => {
      letSave = resolve;
    });
    const execute = vi.spyOn(tool, 'execute').mockImplementation(async (context, input) => {
      await gate;
      return original(context, input);
    });
    try {
      world.testApp.models.enqueueGated({
        kind: 'tool-calls',
        calls: [theme('#111111'), theme('#222222'), theme('#333333')],
      })();
      const sent = await client.submit(session.id, 'Change the main colour');
      await waitFor(() => execute.mock.calls.length === 1);
      await client.abort(sent.runId!);
      await new Promise((resolve) => setTimeout(resolve, 300));
      // The first change is still being saved, so the project isn't free yet.
      expect((await world.run(sent.runId!))?.status).toBe('RUNNING');
      letSave();
      await world.status(sent.runId!, 'ABORTED');
      const { finishedAt } = (await world.run(sent.runId!))!;
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(execute).toHaveBeenCalledTimes(1);
      const versions = await world.dataSource
        .getRepository(CodeVersionEntity)
        .find({ where: { projectId: client.projectId, source: 'AI' } });
      expect(versions.length).toBeLessThanOrEqual(1);
      for (const version of versions) {
        expect(version.createdAt.getTime()).toBeLessThanOrEqual(finishedAt!.getTime());
      }
    } finally {
      letSave();
      execute.mockRestore();
    }
  });

  it('leaves a run waiting for a free worker alone, however long, and ends one whose job is lost', async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    await world.queue().pause();
    world.testApp.models.enqueueText('Here I am.');
    const sent = await client.submit(session.id, 'What can you do?');
    await runs().update(sent.runId!, { startedAt: ago(10 * MINUTE) });
    expect(await get(RunWatchdogService).sweep()).toBe(0);
    expect((await world.run(sent.runId!))?.status).toBe('RUNNING');
    await world.queue().resume();
    await world.status(sent.runId!, 'COMPLETED');

    await world.queue().pause();
    const lost = await client.submit(session.id, 'And now?');
    await world.queue().remove(lost.runId!);
    await runs().update(lost.runId!, { startedAt: ago(2 * MINUTE) });
    expect(await get(RunWatchdogService).sweep()).toBe(1);
    expect((await world.run(lost.runId!))?.status).toBe('INTERRUPTED');
  });

  it("gives a silent run's credits back, runs what was sent into it once, and keeps its word when the worker returns", async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    world.testApp.models.enqueueGated({ kind: 'text', text: 'Too late.' });
    world.testApp.models.enqueueText('Noted.');
    const sent = await client.submit(session.id, 'Tell me about the site');
    await waitFor(() => world.testApp.models.chatCalls === 1);
    const steered = await client.submit(session.id, 'and what are the hours?');
    expect(steered.disposition).toBe('steered');

    await runs().update(sent.runId!, { heartbeatAt: ago(5 * MINUTE) });
    const sweeps = await Promise.all([
      get(RunWatchdogService).sweep(),
      get(RunWatchdogService).sweep(),
    ]);
    expect(sweeps.toSorted((a, b) => a - b)).toEqual([0, 1]);

    await waitFor(async () => (await runs().countBy({ status: 'COMPLETED' })) === 1);
    await waitFor(async () => (await world.queue().getActiveCount()) === 0);
    // The worker, alive after all, stopped too and changed nothing about how the run ended.
    expect(await world.run(sent.runId!)).toMatchObject({
      status: 'INTERRUPTED',
      creditStatus: 'not_charged',
    });
    expect(await runs().count()).toBe(2);
    expect(await held(sent.runId!)).toBe(0);
    const ledger = await world.dataSource
      .getRepository(CreditLedgerEntity)
      .find({ where: { runId: sent.runId! } });
    expect(ledger.map((row) => row.kind).toSorted()).toEqual(
      HOSTED_TESTS ? ['hold', 'release'] : [],
    );
    const question = await world.dataSource
      .getRepository(AgentMessageEntity)
      .findOneOrFail({ where: { sessionId: session.id, role: 'user' }, order: { id: 'DESC' } });
    expect(question.metadata.runId).not.toBe(sent.runId);
  });

  it('gives back holds that finished runs left open, and no others', async () => {
    const { user, project, client } = await world.setUp();
    const session = await client.createSession();
    const old = async (status: AgentRunEntity['status'], finishedMs: number) => {
      const run = await runs().save(
        runs().create({
          id: uuidv7(),
          sessionId: session.id,
          projectId: project.id,
          userId: user.id,
          triggerMessageId: 'x',
          status,
          promptVersion: 'test',
          startedAt: ago(finishedMs + MINUTE),
          finishedAt: ago(finishedMs),
          creditStatus: 'pending',
        }),
      );
      await get(Credits).hold(user.id, run.id, 'quick');
      return run.id;
    };
    const forgotten = await old('INTERRUPTED', 120 * MINUTE);
    const justEnded = await old('COMPLETED', 5 * MINUTE);
    const asking = await old('AWAITING_APPROVAL', 120 * MINUTE);
    const before = await held(forgotten);
    expect(before < 0).toBe(HOSTED_TESTS);

    expect(await get(RunHolds).releaseForgotten()).toBe(1);
    expect(await get(RunHolds).releaseForgotten()).toBe(0);
    expect((await world.run(forgotten))?.creditStatus).toBe('not_charged');
    expect(await held(forgotten)).toBe(0);
    for (const id of [justEnded, asking]) {
      // eslint-disable-next-line no-await-in-loop -- two runs
      expect((await world.run(id))?.creditStatus).toBe('pending');
      // eslint-disable-next-line no-await-in-loop
      expect(await held(id)).toBe(before);
    }
  });

  it("keeps the start of a long reply for a reload: a call's input isn't logged as it's typed", async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    world.testApp.models.enqueueGated({
      kind: 'tool-calls',
      typed: 1,
      calls: [
        {
          name: 'update_theme',
          arguments: { theme: { colors: { primary: '#123456' } }, reason: 'x'.repeat(6_000) },
        },
      ],
    })();
    world.testApp.models.enqueueText('Done.');
    const sent = await client.submit(session.id, 'Change the main colour');
    await waitFor(async () => (await world.run(sent.runId!))?.status === 'COMPLETED', 40_000);
    const chunks: UIMessageChunk[] = await client.readStream(session.id, sent.runId!);
    expect(chunks[0]?.type).toBe('start');
    expect(toolNames(chunks)).toContain('update_theme');
  });

  it('compacts a chat again after a compaction whose job failed', async () => {
    const { client } = await world.setUp();
    const session = await client.createSession();
    for (const [index, text] of ['Hi', 'What can you do?', 'Thanks'].entries()) {
      world.testApp.models.enqueueText(`Reply ${index}.`);
      // eslint-disable-next-line no-await-in-loop -- one run at a time
      const sent = await client.submit(session.id, text);
      // eslint-disable-next-line no-await-in-loop
      await world.status(sent.runId!, 'COMPLETED');
    }
    await waitFor(async () => (await world.queue().getActiveCount()) === 0);
    const compactions = world.dataSource.getRepository(AgentCompactionEntity);
    const before = await compactions.countBy({ sessionId: session.id });
    // A failing model is handled inside the job; the database going away for a moment isn't.
    const read = vi
      .spyOn(get(MessageStore), 'listForSession')
      .mockRejectedValueOnce(new Error('the database went away'));
    await get(RunService).requestCompaction(session.id, 'AUTO');
    await waitFor(() => read.mock.calls.length === 1);
    await waitFor(async () => (await world.queue().getActiveCount()) === 0);
    read.mockRestore();
    world.testApp.models.utilityText = '## What the owner wants\nA look around.';
    await get(RunService).requestCompaction(session.id, 'AUTO');
    await waitFor(async () => (await compactions.countBy({ sessionId: session.id })) > before);
    expect(await compactions.countBy({ sessionId: session.id })).toBe(before + 1);
  });
});
