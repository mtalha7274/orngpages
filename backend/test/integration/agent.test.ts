import type { ApprovalData, StepData } from '@repo/shared/agent';
import { creditsToMicros } from '@repo/shared/plans';
import { APP_DATA_PATH, isSampleMode, projectIntent, SAMPLE_DATA_FILE } from '@repo/shared/app';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUE_NAMES } from '../../src/queue/queue-names';
import { RunWatchdogService } from '../../src/agent/runs/run-watchdog.service';
import { TokenService } from '../../src/auth/token.service';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  AgentCompactionEntity,
  AgentMessageEntity,
  AgentRunEntity,
  CodeVersionEntity,
  ENTITIES,
  ProjectEntity,
  ProjectFileEntity,
} from '../../src/database/entities';
import { DESIGN_PACKS } from '../../src/code/packs';
import { CodeStoreService } from '../../src/code/code-store.service';
import { APPS, sampleAppFiles } from '../app-set/apps';
import { baseProject } from '../app-set/harness';
import { AgentClient, dataParts, toolNames, waitFor } from '../agent-client';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { HOSTED_TESTS } from '../edition';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** The hosted product's welcome credits ($0.50). */
const WELCOME_CREDITS = 50;

/** The reply's text parts, joined. */
async function replyText(client: AgentClient, sessionId: string): Promise<string> {
  const page = await client.messages(sessionId);
  return page.items
    .filter((message) => message.role === 'assistant')
    .flatMap((message) => message.parts)
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join(' ');
}

/** AGENT-PLAN A5.10 / A10.1: the run engine end to end, with the worker in-process and a scripted model. */
describe('agent harness (AGENT-PLAN)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let tokens: TokenService;
  let config: AppConfigService;
  let plannerEnabled: boolean;

  beforeAll(async () => {
    config = new AppConfigService({ ...process.env, INTERACTIVE_APPS_ENABLED: 'false' });
    testApp = await createTestApp({ overrides: [[AppConfigService, config]] });
    plannerEnabled = config.get('ai').AI_PLANNER;
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    tokens = testApp.app.get(TokenService);
  });

  afterEach(async () => {
    // The stream/outcome can finish before the worker's title and compaction writes. Wait before truncating.
    const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.agent));
    await waitFor(
      async () => (await queue.getActiveCount()) === 0 && (await queue.getWaitingCount()) === 0,
    );
    testApp.models.clear();
    config.get('core').INTERACTIVE_APPS_ENABLED = false;
    config.get('ai').AI_PLANNER = plannerEnabled;
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function setUp() {
    // AI turns spend credits (PRICING-PLAN); enough for every turn in the test.
    const user = await userFactory(dataSource)({ creditsPack: 10_000_000 });
    // A built site: without intakeCompletedAt the first message starts a new project, and without firstBuildCompletedAt
    // every edit finishes the first build (LAUNCH-FIXES-PLAN L2.1).
    const project = await projectFactory(dataSource)({
      userId: user.id,
      intakeCompletedAt: new Date(),
      firstBuildCompletedAt: new Date(),
    });
    // A structurally valid page (the editor requires a navbar and a footer).
    await sectionFactory(dataSource)({ projectId: project.id, type: 'navbar', order: 0 });
    const hero = await sectionFactory(dataSource)({
      projectId: project.id,
      type: 'hero',
      order: 1,
    });
    const gallery = await sectionFactory(dataSource)({
      projectId: project.id,
      type: 'gallery',
      order: 2,
    });
    await sectionFactory(dataSource)({ projectId: project.id, type: 'footer', order: 3 });
    const token = tokens.signAccessToken({ sub: user.id, sid: uuidv7() });
    const client = new AgentClient(testApp.app.getHttpServer(), token, project.id);
    return { user, project, hero, gallery, client };
  }

  /** Whether the hero's section file still exists in the project's code. */
  async function heroFile(client: AgentClient): Promise<boolean> {
    const rows = (await dataSource.query(
      `SELECT 1 FROM "project_files" WHERE "projectId" = $1 AND "path" = 'src/sections/Hero.tsx'`,
      [client.projectId],
    )) as unknown[];
    return rows.length > 0;
  }

  function run(id: string): Promise<AgentRunEntity | null> {
    return dataSource.getRepository(AgentRunEntity).findOne({ where: { id } });
  }

  it('builds Maple Street Bakery with an order request form (the store is retired, SX1) and the members area; a menu edit is never blocked', async () => {
    const { client, project } = await setUp();
    await dataSource
      .getRepository(ProjectEntity)
      .update(project.id, { intakeCompletedAt: null, firstBuildCompletedAt: null });
    config.get('core').INTERACTIVE_APPS_ENABLED = true;
    config.get('ai').AI_PLANNER = false;
    const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.agent));
    const session = await client.createSession();
    const turn = async (text: string) => {
      const submitted = await client.submit(session.id, text);
      const chunks = await client.readStream(session.id, submitted.runId!);
      await waitFor(async () => Boolean((await run(submitted.runId!))?.outcome));
      await waitFor(async () => (await queue.getActiveCount()) === 0);
      return chunks;
    };
    const original =
      'Build a website for Maple Street Bakery, a small neighborhood bakery in Austin, Texas. Pages: Home, Menu ' +
      '(breads, pastries and custom cakes with prices), About, and Contact. Customers can pre-order custom cakes: ' +
      'they pick a cake, a size and a pickup date, and add a note. Add a members area where regulars sign in with ' +
      'their email, save their favorite items, and upload photos of their cakes to a "Bake wall" that only ' +
      'signed-in members can see. Warm, friendly style.';
    testApp.models.requirementsText = JSON.stringify([
      {
        id: 'members-area',
        description:
          'Regulars sign in with email, save favorites, and post to a members-only Bake wall',
        evidence: 'Add a members area where regulars sign in with their email',
        capabilities: ['accounts', 'data', 'files'],
        essential: true,
      },
    ]);
    for (let i = 0; i < 4; i++) testApp.models.enqueueText('Built the bakery site.');
    const first = await turn(original);
    expect(JSON.stringify(first)).not.toContain('not enabled');
    expect(dataParts(first, 'data-options')).toEqual([]);
    // STORE-REMOVAL-PLAN SX1: no shop is set up; orders come in through the order request form, and the owner reads
    // so under the reply.
    expect(JSON.stringify(first)).toContain('Orders come in as requests');
    const prompts = JSON.stringify(testApp.models.prompts);
    expect(prompts).toContain('an order request form');
    expect(prompts).toContain('never call add_feature with \\"store\\"');
    expect(
      await dataSource.query(
        `SELECT summary FROM code_versions WHERE "projectId"=$1 AND summary='Added a shop'`,
        [project.id],
      ),
    ).toHaveLength(0);
    // Custom cakes the owner confirms stay one LeadForm, never a table (the 2026-10-21 eval saved cake orders to a
    // table, where no owner would see them).
    expect(prompts).toContain('never save orders to a database table');
    expect(prompts).toContain('messageLabel and messagePlaceholder naming what to write');
    expect(prompts).toContain('Bake wall');
    const saved = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    expect(saved.intakeAnswers.features).toContainEqual(
      expect.objectContaining({ feature: 'store', strength: 'explicit' }),
    );

    testApp.models.clear();
    testApp.models.requirementsText = JSON.stringify([
      {
        id: 'gluten-free',
        description: 'A gluten-free section on the menu with 3 items',
        evidence: 'gluten-free section',
        capabilities: ['pages'],
        essential: true,
      },
    ]);
    for (let i = 0; i < 4; i++) testApp.models.enqueueText('Added a gluten-free section.');
    const menu = await turn('Add a gluten-free section to the menu with 3 items.');
    expect(JSON.stringify(menu)).not.toContain('not enabled');
    expect(dataParts(menu, 'data-options')).toEqual([]);
    expect(testApp.models.chatCalls).toBeGreaterThan(0);
  });

  it('a store asked for at the start builds no shop: the store is retired (STORE-REMOVAL-PLAN SX1)', async () => {
    const { client, project } = await setUp();
    await dataSource.getRepository(ProjectEntity).update(project.id, {
      firstBuildCompletedAt: null,
      intakeAnswers: {
        features: [{ feature: 'store', strength: 'explicit', evidence: 'sell my cakes online' }],
      },
    });
    config.get('core').INTERACTIVE_APPS_ENABLED = true;
    config.get('ai').AI_PLANNER = false;
    const session = await client.createSession();
    for (let i = 0; i < 4; i++) testApp.models.enqueueText('Your order form is ready.');
    const submitted = await client.submit(session.id, 'Add an online shop to sell my cakes');
    await client.readStream(session.id, submitted.runId!);
    await waitFor(async () => Boolean((await run(submitted.runId!))?.outcome));
    expect(
      await dataSource.query(
        `SELECT summary FROM code_versions WHERE "projectId"=$1 AND summary='Added a shop'`,
        [project.id],
      ),
    ).toHaveLength(0);
    expect(JSON.stringify(testApp.models.prompts)).toContain('an order request form');
  });

  it('add_feature("store") adds no shop: the store is retired (STORE-REMOVAL-PLAN SX1)', async () => {
    const { client, project } = await setUp();
    config.get('core').INTERACTIVE_APPS_ENABLED = true;
    config.get('ai').AI_PLANNER = false;
    const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.agent));
    const session = await client.createSession();
    testApp.models.enqueueToolCalls([
      { name: 'add_feature', arguments: { feature: 'store', reason: 'They sell cakes online.' } },
    ]);
    for (let i = 0; i < 4; i++) testApp.models.enqueueText('Added an order form.');
    const submitted = await client.submit(session.id, 'Add an online store');
    await client.readStream(session.id, submitted.runId!);
    await waitFor(async () => Boolean((await run(submitted.runId!))?.outcome));
    await waitFor(async () => (await queue.getActiveCount()) === 0);
    expect(
      await dataSource.query(
        `SELECT path FROM project_files WHERE "projectId" = $1 AND content LIKE '%<CartButton%'`,
        [project.id],
      ),
    ).toEqual([]);
    expect(JSON.stringify(testApp.models.prompts)).toContain(
      "The built-in store isn't offered any more.",
    );
  });

  it.each([false, true])(
    'preserves the MatchMate app request and asks before substituting (existing project: %s)',
    async (existing) => {
      const { client, project } = await setUp();
      if (!existing)
        await dataSource
          .getRepository(ProjectEntity)
          .update(project.id, { intakeCompletedAt: null, firstBuildCompletedAt: null });
      const session = await client.createSession();
      const original =
        'Can you please create a dating app for me, the app will have a matching feature and a chat feature';
      const submitted = await client.submit(session.id, original);
      const chunks = await client.readStream(session.id, submitted.runId!);
      const saved = await dataSource
        .getRepository(ProjectEntity)
        .findOneByOrFail({ id: project.id });
      expect(saved.intakeAnswers.intent?.originalRequest).toBe(original);
      expect(saved.intakeAnswers.intent?.requirements[0]?.capabilities).toEqual(
        expect.arrayContaining(['accounts', 'actions', 'realtime']),
      );
      const choices = dataParts<{ options: { id: string; label: string }[] }>(
        chunks,
        'data-options',
      );
      // fix/store-intent: the go-ahead names what it builds; with nothing else buildable, a website without them.
      expect(choices.at(-1)?.options.map((o) => o.label)).toEqual([
        'Build a website without them',
        'Keep my request and wait',
      ]);
      expect(toolNames(chunks)).toEqual([]);
      expect(
        await dataSource.query(
          `SELECT id FROM code_versions WHERE "projectId"=$1 AND source='AI'`,
          [project.id],
        ),
      ).toEqual([]);
      await waitFor(async () => Boolean((await run(submitted.runId!))?.outcome));
      expect((await run(submitted.runId!))?.outcome).toBe('asked');
    },
  );

  it.each([false, true])(
    'keeps requirements without a question loop, then resumes when enabled (existing project: %s)',
    async (existing) => {
      const { client, project } = await setUp();
      if (!existing)
        await dataSource
          .getRepository(ProjectEntity)
          .update(project.id, { intakeCompletedAt: null, firstBuildCompletedAt: null });
      const session = await client.createSession();
      const original =
        'I want you to create a dating app with matchmaking and chat feature, the UI must look good';
      const queue = testApp.app.get<Queue>(getQueueToken(QUEUE_NAMES.agent));
      const turn = async (text: string, optionId?: string) => {
        const submitted = await client.submit(session.id, text, { optionId });
        const chunks = await client.readStream(session.id, submitted.runId!);
        await waitFor(async () => Boolean((await run(submitted.runId!))?.outcome));
        await waitFor(async () => (await queue.getActiveCount()) === 0);
        return { chunks, savedRun: await run(submitted.runId!) };
      };

      await turn(original);
      const kept = await turn('Keep my app requirements', 'app-keep-request');
      expect(dataParts(kept.chunks, 'data-options')).toEqual([]);
      expect(JSON.stringify(kept.chunks)).toContain('I haven’t started building');
      expect(kept.savedRun?.outcome).toBe('partly_done');
      expect(kept.savedRun?.requirementResults?.[0]?.status).toBe('unsupported');
      // A built site: the kept request stays saved, but a later, unrelated request goes ahead (it used to get the
      // saved reply forever: "add a privacy policy" did nothing). Before the first build the kept request is all
      // there is: the saved reply, no build without it.
      if (existing) testApp.models.enqueueText('Added a privacy policy page.');
      const followUp = await turn(existing ? 'Add a privacy policy page' : 'are you building it?');
      expect(dataParts(followUp.chunks, 'data-options')).toEqual([]);
      expect(JSON.stringify(followUp.chunks).includes('I haven’t started building')).toBe(
        !existing,
      );
      expect(testApp.models.chatCalls > 0).toBe(existing);

      const held = await dataSource
        .getRepository(ProjectEntity)
        .findOneByOrFail({ id: project.id });
      expect(held.intakeAnswers.intent?.originalRequest).toBe(original);
      expect(held.intakeAnswers.intent?.requirements).toHaveLength(1);
      expect(held.intakeAnswers.intent?.alternativeApprovedFor).toBeUndefined();
      expect(held.intakeAnswers.intent?.keptRequirementsFor).toBeTruthy();

      // The exact old option must resume after rollout, rather than taking the old unconditional early return.
      config.get('core').INTERACTIVE_APPS_ENABLED = true;
      config.get('ai').AI_PLANNER = false;
      testApp.models.enqueueToolCalls([
        {
          name: 'update_theme',
          arguments: { theme: { colors: { primary: '#e11d48' } }, reason: 'Begin the app UI' },
        },
      ]);
      testApp.models.enqueueText(
        'Started the app UI; matching and chat still need implementation.',
      );
      testApp.models.enqueueText('The app is still being built.');
      testApp.models.enqueueText('The app is still being built.');
      const resumed = await turn('Keep my app requirements', 'app-keep-request');
      expect(dataParts(resumed.chunks, 'data-options')).toEqual([]);
      expect(JSON.stringify(testApp.models.prompts)).toContain(original);
      const saved = await dataSource
        .getRepository(ProjectEntity)
        .findOneByOrFail({ id: project.id });
      // EN14: a new project's first build is the one-reply build, with its own small tool list (no update_theme); a
      // built project keeps the step-by-step agent.
      expect(toolNames(resumed.chunks).includes('update_theme')).toBe(existing);
      expect(saved.theme.colors.primary === '#e11d48').toBe(existing);
      expect(JSON.stringify(testApp.models.prompts).includes('call `write_files` once')).toBe(
        !existing,
      );
      expect(saved.intakeAnswers.intent?.originalRequest).toBe(original);
      expect(saved.intakeAnswers.intent?.alternativeApprovedFor).toBeUndefined();
      expect(resumed.savedRun?.outcome).toBe('partly_done');
    },
  );

  it.each(["I can't see anything", 'Continue building my app'])(
    'repairs a saved false capability blocker when the owner says %s',
    async (followUp) => {
      const { client, project } = await setUp();
      const original = 'Create a dating app with matchmaking and a chat feature';
      const intent = projectIntent(original);
      intent.requirements.push({
        id: 'bad-assessment',
        evidence: "I can't see anything",
        description: 'Resolve blank preview',
        capabilities: [],
        essential: true,
      });
      await dataSource
        .getRepository(ProjectEntity)
        .update(project.id, { intakeAnswers: { intent } });
      config.get('core').INTERACTIVE_APPS_ENABLED = true;
      config.get('ai').AI_PLANNER = false;
      testApp.models.requirementsText = JSON.stringify([
        {
          id: 'wrong',
          evidence: followUp,
          description: followUp,
          capabilities: [],
          essential: true,
        },
      ]);
      testApp.models.enqueueToolCalls([
        {
          name: 'update_theme',
          arguments: {
            theme: { colors: { primary: '#e11d48' } },
            reason: 'Continue the saved app',
          },
        },
      ]);
      testApp.models.enqueueText('The app still needs implementation and verification.');
      testApp.models.enqueueText('The app still needs implementation and verification.');
      const session = await client.createSession();
      const submitted = await client.submit(session.id, followUp);
      const chunks = await client.readStream(session.id, submitted.runId!);
      expect(dataParts(chunks, 'data-options')).toEqual([]);
      expect(toolNames(chunks)).toContain('update_theme');
      const saved = await dataSource
        .getRepository(ProjectEntity)
        .findOneByOrFail({ id: project.id });
      expect(saved.intakeAnswers.intent?.requirements).toEqual(
        projectIntent(original).requirements,
      );
      expect(saved.intakeAnswers.intent?.originalRequest).toBe(original);
      expect(
        await dataSource.query('SELECT id FROM ai_usages WHERE "runId"=$1 AND purpose=\'lane\'', [
          submitted.runId,
        ]),
      ).toEqual([]);
    },
  );

  it('runs a tool loop, streams steps and persists the reply', async () => {
    const { client } = await setUp();
    const session = await client.createSession();
    testApp.models.enqueueToolCalls([
      {
        name: 'update_theme',
        arguments: {
          theme: { colors: { primary: '#1d4ed8' } },
          reason: 'owner asked',
        },
      },
    ]);
    testApp.models.enqueueText('Done — the headline banner is light blue now.');

    const submitted = await client.submit(session.id, 'Make the headline banner light blue');
    expect(submitted.disposition).toBe('started');
    const chunks = await client.readStream(session.id, submitted.runId!);

    expect(toolNames(chunks)).toEqual(['update_theme']);
    const steps = dataParts<StepData>(chunks, 'data-step');
    expect(steps.at(-1)).toMatchObject({ status: 'done', label: expect.any(String) });
    expect(steps.at(-1)?.changeSetId).toBeTruthy();
    expect(chunks.some((chunk) => chunk.type === 'data-page-updated')).toBe(true);

    await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
    const page = await client.messages(session.id);
    expect(page.items.map((message) => message.role)).toEqual(['user', 'assistant']);
    const reply = page.items[1]!;
    expect(reply.id).toBe(submitted.runId);
    expect(reply.parts.some((part) => part.type === 'text' && part.text.includes('headline'))).toBe(
      true,
    );
  });
  it('preserves an unfamiliar follow-up requirement and blocks an unapproved substitute', async () => {
    const { client, project } = await setUp();
    testApp.models.requirementsText = JSON.stringify([
      {
        id: 'sms',
        description: 'Send text alerts to customers',
        evidence: 'Send SMS alerts',
        capabilities: [],
        essential: true,
      },
    ]);
    const session = await client.createSession();
    const submitted = await client.submit(session.id, 'Send SMS alerts to customers');
    const chunks = await client.readStream(session.id, submitted.runId!);
    expect(toolNames(chunks)).toEqual([]);
    const saved = await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
    expect(saved.intakeAnswers.intent?.requirements[0]?.capabilities).toEqual([]);
    expect(saved.intakeAnswers.intent?.requirements[0]?.description).toContain('text alerts');
    expect(dataParts(chunks, 'data-options').length).toBeGreaterThan(0);
    await waitFor(async () => Boolean((await run(submitted.runId!))?.outcome));
    expect((await run(submitted.runId!))?.outcome).toBe('asked');
  });

  it('builds a planned first build in one reply: code ticks the steps and the check, and the build’s own words are the reply (EN14, EN15.D4)', async () => {
    const user = await userFactory(dataSource)({ creditsPack: 10_000_000 });
    // Described but never built: the build lane plans it first (BUILD-DEPTH-PLAN BD1).
    const project = await projectFactory(dataSource)({
      userId: user.id,
      intakeCompletedAt: new Date(),
      firstBuildCompletedAt: null,
    });
    await sectionFactory(dataSource)({ projectId: project.id, type: 'navbar', order: 0 });
    await sectionFactory(dataSource)({ projectId: project.id, type: 'hero', order: 1 });
    await sectionFactory(dataSource)({ projectId: project.id, type: 'footer', order: 2 });
    const client = new AgentClient(
      testApp.app.getHttpServer(),
      tokens.signAccessToken({ sub: user.id, sid: uuidv7() }),
      project.id,
    );
    const session = await client.createSession();
    // The planner's answer, then the build: one loop that ticks each step as it lands, then the summary.
    testApp.models.enqueueText(
      [
        '<plan>',
        "I'll build your pool cleaning site.",
        '**Pages:** Home',
        '</plan>',
        '<steps>',
        '1. Set up the look with colours and fonts',
        '2. Write the home page',
        '3. Check every page on phone and desktop',
        '</steps>',
        '<brief>',
        'Customers: busy homeowners in Austin who want a clean pool without the hassle. Home page: a hero with the promise of crystal clear water every week, the services, and a contact form. Voice: friendly and straightforward. Look: crisp Swiss minimal, white base with one blue accent.',
        '</brief>',
      ].join('\n'),
    );
    // The one reply: every change in one write (here an edit), which ends the call once it saves.
    testApp.models.enqueueToolCalls([
      {
        name: 'edit_files',
        arguments: {
          edits: [
            {
              path: 'src/sections/Hero.tsx',
              oldText: '</h1>',
              newText: ' Crystal clear pools</h1>',
            },
          ],
          summary: 'Wrote the headline',
          reason: 'the brief',
        },
      },
    ]);
    // Room for a finish pass, should the checks find anything.
    testApp.models.enqueueText('Fixed.');
    testApp.models.enqueueText('Fixed.');

    const submitted = await client.submit(session.id, 'Build my pool cleaning website');
    const chunks = await client.readStream(session.id, submitted.runId!);

    const plans = dataParts<{ items: { id: string; title: string; status: string }[] }>(
      chunks,
      'data-plan',
    ).filter((plan) => plan.items.length > 0);
    // The owner's plan keeps its titles; code ticked every step once the write saved, and the check after the checks.
    expect(plans.at(-1)?.items).toEqual([
      { id: 'p1', title: 'Set up the look with colours and fonts', status: 'done' },
      { id: 'p2', title: 'Write the home page', status: 'done' },
      { id: 'p3', title: 'Check every page on phone and desktop', status: 'done' },
    ]);
    expect(toolNames(chunks)).toEqual(expect.arrayContaining(['edit_files']));
    const text = chunks
      .filter((chunk) => chunk.type === 'text-delta')
      .map((chunk) => (chunk as { delta: string }).delta)
      .join('');
    // No summary call: with no words from the build, the plan's steps are the reply.
    expect(text).toContain("It's ready");
    expect(JSON.stringify(testApp.models.prompts)).not.toContain(
      'Now write the reply to the owner',
    );
    expect(JSON.stringify(testApp.models.prompts)).toContain('call `write_files` once');
    await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
  });

  // Credits are the hosted product's (OPEN-SOURCE-PLAN OS3.7.3): the core alone charges nothing.
  it.runIf(HOSTED_TESTS).each([
    // BQ0.2: the free-credit ceiling is $0.60, so the 50 welcome credits ($0.50) are the limit.
    { balance: WELCOME_CREDITS, billedUsd: 0.55, chargedMicros: 500_000 },
    { balance: 3, billedUsd: 0.02, chargedMicros: 20_000 },
  ])(
    'bounds the first-build spend with $balance credits and absorbs provider overflow',
    async ({ balance, billedUsd, chargedMicros }) => {
      config.get('ai').AI_PLANNER = false;
      const user = await userFactory(dataSource)({ creditsPack: creditsToMicros(balance) });
      const project = await projectFactory(dataSource)({
        userId: user.id,
        intakeCompletedAt: new Date(),
        firstBuildCompletedAt: null,
      });
      const client = new AgentClient(
        testApp.app.getHttpServer(),
        tokens.signAccessToken({ sub: user.id, sid: uuidv7() }),
        project.id,
      );
      const session = await client.createSession();
      testApp.models.enqueueToolCalls(
        [
          {
            // EN14: the one-reply build's tools; this file doesn't exist, so nothing saves.
            name: 'edit_files',
            arguments: {
              edits: [{ path: 'src/sections/Missing.tsx', oldText: 'a', newText: 'b' }],
              summary: 'Wrote the headline',
              reason: 'Choose the MVP palette',
            },
          },
        ],
        billedUsd,
      );
      const submitted = await client.submit(session.id, 'Build my pool cleaning website');
      const chunks = await client.readStream(session.id, submitted.runId!);
      await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
      const saved = (await run(submitted.runId!))!;
      expect(saved.creditAction).toBe('build');
      // Requirement assessment is also real usage; the provider fixture controls the expensive build call.
      const costMicros = Math.round(Number(saved.costUsd) * 1e6);
      const expectedCharge = Math.min(
        costMicros,
        balance === WELCOME_CREDITS ? chargedMicros : creditsToMicros(balance),
      );
      expect(saved.chargedMicros).toBe(expectedCharge);
      expect(saved.overflowMicros).toBeGreaterThanOrEqual(
        Math.round(billedUsd * 1e6) - chargedMicros,
      );
      expect(testApp.models.chatCalls).toBe(1);
      expect(saved.outcome).not.toBe('done');
      expect(toolNames(chunks)).toEqual(['edit_files']);
      const usage = dataParts<{ usedMicros: number; balanceMicros: number }>(
        chunks,
        'data-credits',
      ).at(-1)!;
      expect(usage.usedMicros).toBe(expectedCharge);
      expect(usage.balanceMicros).toBe(creditsToMicros(balance) - expectedCharge);
      const savedProject = await dataSource
        .getRepository(ProjectEntity)
        .findOneByOrFail({ id: project.id });
      expect(savedProject.firstBuildCompletedAt).toBeNull();
    },
  );

  it('queues a second chat behind the running one and starts it automatically', async () => {
    const { client } = await setUp();
    const chatA = await client.createSession();
    const chatB = await client.createSession();
    const release = testApp.models.enqueueGated({ kind: 'text', text: 'First.' });
    testApp.models.enqueueText('Second.');

    const first = await client.submit(chatA.id, 'What can you do?');
    await waitFor(() => testApp.models.chatCalls === 1);
    const second = await client.submit(chatB.id, 'And who reached out?');
    expect(second.disposition).toBe('queued');
    expect(second.queuePosition).toBe(1);

    release();
    await waitFor(async () => (await run(first.runId!))?.status === 'COMPLETED');
    await waitFor(async () => (await run(second.runId!))?.status === 'COMPLETED');
    const chunks = await client.readStream(chatB.id, second.runId!);
    expect(chunks.some((chunk) => chunk.type === 'text-delta' && chunk.delta === 'Second.')).toBe(
      true,
    );
  });

  it('folds a message sent mid-run into the same run (steering)', async () => {
    const { client } = await setUp();
    const session = await client.createSession();
    const release = testApp.models.enqueueGated({
      kind: 'tool-calls',
      calls: [{ name: 'list_files', arguments: {} }],
    });
    testApp.models.enqueueText('Here is your page, and noted about the phone number.');

    const submitted = await client.submit(session.id, 'Show me the page');
    await waitFor(() => testApp.models.chatCalls === 1);
    const steered = await client.submit(session.id, 'also add my phone number 555-0100');
    expect(steered).toMatchObject({ disposition: 'steered', runId: submitted.runId });

    release();
    await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
    expect(JSON.stringify(testApp.models.prompts[1])).toContain('555-0100');
    // The reply marks where it took the message in, and the history shows it there only (not as its own row too).
    const reply = await dataSource
      .getRepository(AgentMessageEntity)
      .findOneOrFail({ where: { id: submitted.runId! } });
    const steerPart = (reply.parts as { type: string; data?: { messageId: string } }[]).find(
      (part) => part.type === 'data-steer',
    );
    expect(steerPart?.data?.messageId).toBeTruthy();
    const history = await client.messages(session.id);
    const ids = history.items.map((message) => message.id);
    expect(ids).toContain(reply.id);
    expect(ids).not.toContain(steerPart!.data!.messageId);
  });

  it('pauses on a risky action for approval, then carries it out once approved', async () => {
    const { client } = await setUp();
    const session = await client.createSession();
    testApp.models.enqueueToolCalls([
      {
        id: 'remove-1',
        name: 'delete_file',
        arguments: {
          path: 'src/sections/Hero.tsx',
          summary: 'Removed the welcome banner',
          reason: 'owner asked',
        },
      },
    ]);
    testApp.models.enqueueText('Tap Remove when you are ready.');

    const submitted = await client.submit(session.id, 'Remove the welcome banner');
    const chunks = await client.readStream(session.id, submitted.runId!);
    const card = dataParts<ApprovalData>(chunks, 'data-approval')[0];
    expect(card).toMatchObject({ kind: 'remove_section', toolCallId: 'remove-1' });
    await waitFor(async () => (await run(submitted.runId!))?.status === 'AWAITING_APPROVAL');
    expect(await heroFile(client)).toBe(true);

    testApp.models.enqueueText('Removed the welcome banner.');
    const continuation = await client.approve(submitted.runId!, 'remove-1', true);
    await waitFor(async () => (await run(continuation.runId!))?.status === 'COMPLETED');
    expect(await heroFile(client)).toBe(false);

    const paused = await dataSource.getRepository(AgentMessageEntity).findOneOrFail({
      where: { id: submitted.runId! },
    });
    const answered = (paused.parts as { type: string; data?: ApprovalData }[]).find(
      (part) => part.type === 'data-approval',
    );
    expect(answered?.data?.answer).toBe('approved');
  });

  it('remembers an early preference after the chat is compacted (A10.2)', async () => {
    const { client } = await setUp();
    const session = await client.createSession();
    for (const text of ['Noted — no purple, ever.', 'Sure.', 'Done.']) {
      testApp.models.enqueueText(text);
    }
    for (const message of ['Please never use purple anywhere.', 'What can you do?', 'Thanks!']) {
      // eslint-disable-next-line no-await-in-loop -- one run at a time, in order
      const submitted = await client.submit(session.id, message);
      // eslint-disable-next-line no-await-in-loop
      await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
    }

    testApp.models.utilityText =
      '## What the owner wants\nA summer refresh.\n## Decisions & preferences\n- Never use purple.\n## What the AI changed in this chat\nNone\n## Open threads\nNone\n## New facts about the business\nNone';
    await client.compact(session.id);
    await waitFor(
      async () =>
        (await dataSource
          .getRepository(AgentCompactionEntity)
          .count({ where: { sessionId: session.id } })) === 1,
    );

    testApp.models.enqueueText('Warm oranges and sand tones would suit it.');
    const next = await client.submit(session.id, 'Which colors would suit a summer refresh?');
    await waitFor(async () => (await run(next.runId!))?.status === 'COMPLETED');
    const prompt = JSON.stringify(testApp.models.prompts.at(-1));
    expect(prompt).toContain('Never use purple');
    expect(prompt).toContain('older messages were summarized');
  });

  it('stops a run on request and keeps what it already did', async () => {
    const { client } = await setUp();
    const session = await client.createSession();
    testApp.models.enqueueGated({ kind: 'text', text: 'never streamed' });

    const submitted = await client.submit(session.id, 'Write me a long story');
    await waitFor(() => testApp.models.chatCalls === 1);
    await client.abort(submitted.runId!);
    await waitFor(async () => (await run(submitted.runId!))?.status === 'ABORTED');
    expect((await run(submitted.runId!))?.finishedAt).not.toBeNull();
  });

  it('the watchdog reaps a run whose worker died and hands the project on', async () => {
    const { project, user, client } = await setUp();
    const session = await client.createSession();
    const runs = dataSource.getRepository(AgentRunEntity);
    const stale = await runs.save(
      runs.create({
        id: uuidv7(),
        sessionId: session.id,
        projectId: project.id,
        userId: user.id,
        triggerMessageId: 'gone',
        status: 'RUNNING',
        promptVersion: 'test',
        heartbeatAt: new Date(Date.now() - 5 * 60_000),
        startedAt: new Date(Date.now() - 5 * 60_000),
      }),
    );

    await expect(testApp.app.get(RunWatchdogService).sweep()).resolves.toBe(1);
    expect((await run(stale.id))?.status).toBe('INTERRUPTED');
    const note = await dataSource
      .getRepository(AgentMessageEntity)
      .findOneOrFail({ where: { id: stale.id } });
    expect(JSON.stringify(note.parts)).toContain('interrupted');
  });

  it('starts a first build from a design pack, before the first model call (BUILDER-QUALITY-PLAN BQ4.4)', async () => {
    config.get('ai').AI_PLANNER = false;
    config.get('ai').AI_DESIGN_PACKS = true;
    try {
      const user = await userFactory(dataSource)({ creditsPack: 10_000_000 });
      const project = await projectFactory(dataSource)({
        userId: user.id,
        businessType: 'pool cleaning',
        intakeCompletedAt: new Date(),
        firstBuildCompletedAt: null,
      });
      const client = new AgentClient(
        testApp.app.getHttpServer(),
        tokens.signAccessToken({ sub: user.id, sid: uuidv7() }),
        project.id,
      );
      const session = await client.createSession();
      testApp.models.enqueueText('Your site is ready.');
      const submitted = await client.submit(session.id, 'Build my pool cleaning website');
      await client.readStream(session.id, submitted.runId!);
      await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');

      const versions = await dataSource
        .getRepository(CodeVersionEntity)
        .find({ where: { projectId: project.id }, order: { createdAt: 'ASC' } });
      expect(versions.map((version) => version.summary)).toContainEqual(
        expect.stringMatching(/^Design pack: /),
      );
      const theme = (
        await dataSource
          .getRepository(ProjectFileEntity)
          .findOneByOrFail({ projectId: project.id, path: 'theme.json' })
      ).content;
      expect(DESIGN_PACKS.map((pack) => pack.theme.preset)).toContain(JSON.parse(theme).preset);
      // The model's first call already saw the look and its blocks (PQ5) and was told to adapt them.
      expect(JSON.stringify(testApp.models.prompts[0])).toContain(
        'a home page composed from blocks',
      );
      // Its sections are all still the pack's sample copy, so the first build isn't done.
      expect(
        (await dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id }))
          .firstBuildCompletedAt,
      ).toBeNull();
    } finally {
      config.get('ai').AI_DESIGN_PACKS = false;
    }
  });

  /** A built app on sample data (K1/K2): its look, then its pages and seed, as a sample-mode first build saves them. */
  async function sampleApp(id: string) {
    const user = await userFactory(dataSource)({ creditsPack: 10_000_000 });
    const project = await projectFactory(dataSource)({
      userId: user.id,
      intakeCompletedAt: new Date(),
      firstBuildCompletedAt: new Date(),
    });
    const store = testApp.app.get(CodeStoreService);
    await store.ensureCode(project.id);
    const started = await store.applyEdits(
      project.id,
      user.id,
      [{ kind: 'write', path: APP_DATA_PATH, content: SAMPLE_DATA_FILE }],
      { source: 'MIGRATION', summary: 'Started on sample data' },
    );
    expect(started.ok).toBe(true);
    const app = APPS.find((candidate) => candidate.id === id)!;
    const files = await baseProject(app.pack, app.type);
    for (const [path, content] of sampleAppFiles(app)) files.set(path, content);
    const current = await store.readFiles(project.id);
    const saved = await store.applyEdits(
      project.id,
      user.id,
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
    expect(saved.ok).toBe(true);
    const token = tokens.signAccessToken({ sub: user.id, sid: uuidv7() });
    return {
      project,
      store,
      client: new AgentClient(testApp.app.getHttpServer(), token, project.id),
    };
  }

  it('"Make it real" sets up sign-in and saved data by code, with no model call (BUILDER-ENHANCEMENTS K3)', async () => {
    config.get('core').INTERACTIVE_APPS_ENABLED = true;
    const { client, store, project } = await sampleApp('habits');
    const session = await client.createSession();
    const submitted = await client.submit(session.id, 'Make it real');
    await client.readStream(session.id, submitted.runId!);
    await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
    const files = await store.readFiles(project.id);
    expect(isSampleMode(files)).toBe(false);
    expect(JSON.parse(files.get('app/schema.json')!).collections.habits.access).toBe('own');
    const text = await replyText(client, session.id);
    expect(text).toContain('People now sign in with their email.');
    expect(text).toContain('Each person sees only their own habits and checkins.');
    expect(testApp.models.chatCalls).toBe(0);
  });

  it('a check that has to move to the server and fails leaves the app on sample data, unchanged (K3)', async () => {
    config.get('core').INTERACTIVE_APPS_ENABLED = true;
    const { client, store, project } = await sampleApp('dating');
    const before = await store.readFiles(project.id);
    const session = await client.createSession();
    // The scripted model has no answer for the one model step, so it fails; nothing may be saved half way.
    const submitted = await client.submit(session.id, 'Can you set up accounts?');
    await client.readStream(session.id, submitted.runId!);
    await waitFor(async () => (await run(submitted.runId!))?.status === 'COMPLETED');
    const after = await store.readFiles(project.id);
    expect(isSampleMode(after)).toBe(true);
    expect(after.get('app/schema.json')).toBe(before.get('app/schema.json'));
    expect(await replyText(client, session.id)).toContain(
      'so nothing changed and your app still runs on sample data',
    );
  });
});
