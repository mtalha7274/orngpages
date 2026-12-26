import type { ProjectRight } from '@repo/shared';
import type { ApprovalData } from '@repo/shared/agent';
import { isSampleMode } from '@repo/shared/app';
import { MAKE_REAL_PUBLISH_OPTION } from '@repo/shared/publish';
import { uuidv7 } from 'uuidv7';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import type { ToolContext } from '../../src/chat/tools/agent-tool.interface';
import { ToolRegistry } from '../../src/chat/tools/tool-registry.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import {
  DeploymentEntity,
  ProjectEntity,
  type AgentRunEntity,
  type UserEntity,
} from '../../src/database/entities';
import { Credits, ProjectAccess } from '../../src/edition/ports';
import { UnmeteredCredits } from '../../src/edition/self-hosted';
import { FREE_LIMIT_MESSAGE } from '../../src/plans/entitlement.service';
import { AgentClient, dataParts, waitFor } from '../agent-client';
import { agentWorld } from '../agent-world';
import { projectFactory, userFactory } from '../factories';
import { FakeTeamAccess } from '../fakes/fake-team-access';
import { writeSampleApp } from '../sample-app';

/** Credits that can run out, without the hosted ledger. */
class SwitchedCredits extends UnmeteredCredits {
  empty = false;

  override hold(): ReturnType<UnmeteredCredits['hold']> {
    return Promise.resolve(
      this.empty ? { ok: false, balance: 0 } : { ok: true, heldMicros: 0, balance: 0 },
    );
  }
}

async function replyOf(client: AgentClient, sessionId: string): Promise<string> {
  const { items } = await client.messages(sessionId);
  const reply = items.findLast((message) => message.role === 'assistant');
  return (reply?.parts ?? []).map((part) => (part.type === 'text' ? part.text : '')).join(' ');
}

describe('publishing and approvals from the chat', () => {
  const access = new FakeTeamAccess();
  const credits = new SwitchedCredits();
  const world = agentWorld(() => ({
    overrides: [
      [ProjectAccess, access],
      [Credits, credits],
    ],
    env: {
      INTERACTIVE_APPS_ENABLED: 'true',
      BILLING_ENABLED: 'true',
      // The hosted edition runs this file too, and there billing needs these (nothing here calls Paddle).
      PADDLE_API_KEY: 'test',
      PADDLE_WEBHOOK_SECRET: 'whsec-test',
      PADDLE_PRICE_STARTER_MONTHLY: 'pri_test',
    },
  }));
  const deployments = () => world.dataSource.getRepository(DeploymentEntity).find();

  beforeEach(() => {
    access.dataSource = world.dataSource;
    access.shares.clear();
    credits.empty = false;
  });

  /** "Set up and publish" on an app built on sample data. */
  async function setUpAndPublish(client: AgentClient): Promise<{
    run: AgentRunEntity | null;
    reply: string;
  }> {
    const session = await client.createSession();
    const sent = await client.submit(session.id, 'Set up and publish', {
      optionId: MAKE_REAL_PUBLISH_OPTION,
    });
    await world.status(sent.runId!, 'COMPLETED');
    return { run: await world.run(sent.runId!), reply: await replyOf(client, session.id) };
  }

  async function member(
    project: ProjectEntity,
    rights: ProjectRight[],
  ): Promise<{ user: UserEntity; client: AgentClient }> {
    const user = await userFactory(world.dataSource)();
    access.shares.set(`${project.id}:${user.id}`, new Set(rights));
    return { user, client: world.as(user.id, project.id) };
  }

  it('sets an app up but doesn’t publish it for a member who may not publish', async () => {
    const { project } = await world.setUp();
    const store = await writeSampleApp(world.testApp, project, 'habits');
    const { client } = await member(project, ['view', 'chat', 'edit']);
    const { reply } = await setUpAndPublish(client);
    expect(isSampleMode(await store.readFiles(project.id))).toBe(false);
    expect(await deployments()).toEqual([]);
    expect(reply).toContain("It isn't published: only the owner can publish it, or allow you to.");
    expect(reply).not.toContain('going live now');
  });

  it('publishes for a member who may, in their name', async () => {
    const { project } = await world.setUp();
    await writeSampleApp(world.testApp, project, 'habits');
    const { user, client } = await member(project, ['view', 'chat', 'edit', 'publish']);
    const { reply } = await setUpAndPublish(client);
    expect(await deployments()).toMatchObject([{ projectId: project.id, actorUserId: user.id }]);
    expect(reply).toContain("It's going live now");
  });

  it('keeps to the plan’s live sites, in publish_site’s words', async () => {
    const { user, project, client } = await world.setUp();
    await projectFactory(world.dataSource)({ userId: user.id, status: 'PUBLISHED' });
    await writeSampleApp(world.testApp, project, 'habits');
    const { reply } = await setUpAndPublish(client);
    expect(await deployments()).toEqual([]);
    expect(reply).toContain(FREE_LIMIT_MESSAGE);
  });

  it('charges nothing for a "Make it real" that set nothing up', async () => {
    const { project, client } = await world.setUp();
    const store = await writeSampleApp(world.testApp, project, 'dating');
    // The scripted model has no answer for the one model step, so it fails.
    const { run, reply } = await setUpAndPublish(client);
    expect(isSampleMode(await store.readFiles(project.id))).toBe(true);
    expect(reply).toContain('so nothing changed and your app still runs on sample data');
    expect(run?.creditStatus).toBe('not_charged');
    expect(await deployments()).toEqual([]);
  });

  describe('a card answered with no credits left', () => {
    const HERO = 'src/sections/Hero.tsx';

    async function asked(client: AgentClient) {
      const session = await client.createSession();
      world.testApp.models.enqueueToolCalls([
        {
          id: 'remove-1',
          name: 'delete_file',
          arguments: { path: HERO, summary: 'Removed the welcome banner', reason: 'owner asked' },
        },
      ]);
      world.testApp.models.enqueueText('Tap Remove when you are ready.');
      const sent = await client.submit(session.id, 'Remove the welcome banner');
      const chunks = await client.readStream(session.id, sent.runId!);
      expect(dataParts<ApprovalData>(chunks, 'data-approval')).toHaveLength(1);
      await world.status(sent.runId!, 'AWAITING_APPROVAL');
      credits.empty = true;
      return { session, runId: sent.runId!, calls: world.testApp.models.chatCalls };
    }
    const files = (project: ProjectEntity) =>
      world.testApp.app.get(CodeStoreService).readFiles(project.id);

    it('does what was approved, with no model call, and then says credits are out', async () => {
      const { project, client } = await world.setUp();
      const { session, runId, calls } = await asked(client);
      expect((await files(project)).has(HERO)).toBe(true);
      const answer = await client.approve(runId, 'remove-1', true);
      await world.status(answer.runId!, 'COMPLETED');
      expect((await files(project)).has(HERO)).toBe(false);
      expect(world.testApp.models.chatCalls).toBe(calls);
      const reply = await replyOf(client, session.id);
      expect(reply).toContain('Removed the welcome banner.');
      expect(reply).toContain('out of credits');
    });

    it('leaves a declined one alone, without asking for a top-up', async () => {
      const { project, client } = await world.setUp();
      const { session, runId } = await asked(client);
      const answer = await client.approve(runId, 'remove-1', false);
      await waitFor(async () => (await world.run(answer.runId!))?.status === 'COMPLETED');
      expect((await files(project)).has(HERO)).toBe(true);
      const reply = await replyOf(client, session.id);
      expect(reply).toContain("I won't do that");
      expect(reply).not.toContain('credits');
    });

    // EB9.1: a shared tool takes its caller from this context; without it, it would act as the owner.
    describe('runs the tool as who asked', () => {
      /** Approves the card and gives what the tool was told about its caller. */
      async function approvedContext(client: AgentClient, approver = client): Promise<ToolContext> {
        const tool = world.testApp.app.get(ToolRegistry).get('delete_file')!;
        const contexts: ToolContext[] = [];
        const execute = tool.execute.bind(tool);
        const spy = vi.spyOn(tool, 'execute').mockImplementation((context, input) => {
          contexts.push(context);
          return execute(context, input);
        });
        try {
          const { runId } = await asked(client);
          const answer = await approver.approve(runId, 'remove-1', true);
          await world.status(answer.runId!, 'COMPLETED');
          expect(contexts).toHaveLength(1);
          return contexts[0]!;
        } finally {
          spy.mockRestore();
        }
      }

      it('a member, never the owner', async () => {
        const { user: owner, project } = await world.setUp();
        const { user, client } = await member(project, ['view', 'chat', 'edit']);
        const context = await approvedContext(client);
        expect(context).toMatchObject({
          user: { id: owner.id },
          actorUserId: user.id,
          impersonated: false,
          rights: new Set(['view', 'chat', 'edit']),
        });
        expect(context.signal).toBeInstanceOf(AbortSignal);
      });

      it('still the member when the owner is the one who answers', async () => {
        const { project, client: owner } = await world.setUp();
        const { user, client } = await member(project, ['view', 'chat', 'edit']);
        const context = await approvedContext(client, owner);
        expect(context).toMatchObject({
          actorUserId: user.id,
          rights: new Set(['view', 'chat', 'edit']),
        });
      });

      it('our team, when it answers in "Open as user"', async () => {
        const { user, project, client } = await world.setUp();
        const token = world.testApp.app
          .get(TokenService)
          .signAccessToken({ sub: user.id, sid: uuidv7(), imp: uuidv7() });
        const team = new AgentClient(world.testApp.app.getHttpServer(), token, project.id);
        expect(await approvedContext(client, team)).toMatchObject({
          actorUserId: user.id,
          impersonated: true,
        });
      });
    });
  });
});
