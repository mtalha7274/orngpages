import {
  blockedRequirements,
  featureBuildNote,
  featureNoticeText,
  intentBlock,
  mergeProjectIntent,
  type ProjectRequirement,
  type ResolvedFeature,
} from '@repo/shared/app';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callNewProjectAssessment, type callRequirementAssessment } from '../requirements-call';
import { FeatureIntentService } from '../../../apps/feature-intent.service';
import type { ProjectEntity } from '../../../database/entities';
import type { AgentWriter, RunToolState } from '../../tools/ai-sdk-adapter';
import { BackendChooser } from './backend-choice';
import { RunRequirements } from './requirements';

/** What the scripted requirement assessment returns next (the fake model's answer). */
let scripted: ProjectRequirement[] = [];
/** What the scripted assessment says the project is. */
let scriptedKind: 'product' | 'website' | null = 'website';
vi.mock('../requirements-call', () => ({
  callNewProjectAssessment: vi.fn<typeof callNewProjectAssessment>(async () => ({
    name: 'Maple Street Bakery',
    kind: scriptedKind,
    type: 'bakery',
    description: 'A neighborhood bakery in Austin.',
    country: 'US',
    requirements: scripted,
    usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 },
    modelId: 'test/utility',
  })),
  callRequirementAssessment: vi.fn<typeof callRequirementAssessment>(async () => ({
    requirements: scripted,
    usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 },
    modelId: 'test/utility',
  })),
}));

const TURN_1 =
  'Build a website for Maple Street Bakery, a small neighborhood bakery in Austin, Texas. Pages: Home, Menu ' +
  '(breads, pastries and custom cakes with prices), About, and Contact. Customers can pre-order custom cakes: they ' +
  'pick a cake, a size and a pickup date, and add a note. Add a members area where regulars sign in with their ' +
  'email, save their favorite items, and upload photos of their cakes to a "Bake wall" that only signed-in members ' +
  'can see. Warm, friendly style.';
const TURN_2 =
  'Build it now, and use an order request form for the cake pre-orders instead of online ordering, so orders come ' +
  'to my Leads inbox. Keep the members area with sign-in, saved favorites and the Bake wall.';
const TURN_4 = 'Change the main color to a soft green and make the hero headline bigger.';
const TURN_5 = 'Add a gluten-free section to the menu with 3 items.';
const SUPPORT = 'support@example.com';

/** A realistic first assessment with no `store` capability anywhere: only the phrase scan ("pre-order") adds it. */
const TURN_1_MODEL: ProjectRequirement[] = [
  {
    id: 'cake-preorders',
    description: 'Customers pre-order a custom cake: cake, size, pickup date and a note',
    evidence: 'Customers can pre-order custom cakes',
    capabilities: ['interactive', 'data'],
    essential: true,
  },
  {
    id: 'members-area',
    description:
      'Regulars sign in with email, save favorites, and post to a members-only Bake wall',
    evidence: 'Add a members area where regulars sign in with their email',
    capabilities: ['accounts', 'data', 'files'],
    essential: true,
  },
];
const GLUTEN_FREE: ProjectRequirement[] = [
  {
    id: 'gluten-free-section',
    description: 'A gluten-free section on the menu with 3 items',
    evidence: TURN_5,
    capabilities: ['pages'],
    essential: true,
  },
];

const state = () => ({ costUsd: 0, priciestCallUsd: 0, budgetUsd: 10 }) as unknown as RunToolState;

/** Maple Street Bakery (production, 2026-10-21): every store request dead-ended on "Online ordering is not enabled
 * for this account" after OFFER-PLAN OF1.12, and a menu edit brought the block back after an approval. */
describe('store intent guard (fix/store-intent)', () => {
  let project: ProjectEntity;
  let requirements: RunRequirements;
  let intentService: FeatureIntentService;
  let texts: string[];
  let options: string[][];
  let interactiveApps: boolean;
  let builtIn: boolean;
  let supabase: boolean;
  let plan: string | null;
  const writer = {
    write: (part: { type: string; delta?: string; data?: { options: { label: string }[] } }) => {
      if (part.type === 'text-delta') texts.push(part.delta!);
      if (part.type === 'data-options') options.push(part.data!.options.map((o) => o.label));
    },
  } as unknown as AgentWriter;
  const run = {} as never;
  const session = {} as never;
  const signal = new AbortController().signal;

  beforeEach(() => {
    texts = [];
    options = [];
    interactiveApps = true;
    builtIn = true;
    supabase = false;
    plan = 'pro';
    scripted = [];
    scriptedKind = 'website';
    project = {
      id: 'p1',
      userId: 'u1',
      name: 'Untitled project',
      intakeAnswers: {},
      siteSettings: {},
      codeVersionId: null,
    } as unknown as ProjectEntity;
    const projects = {
      update: async () => undefined,
      findOneOrFail: async () => project,
      manager: { findOne: async () => ({ id: 'u1' }) },
    };
    const config = {
      get: (key: string) =>
        key === 'mail'
          ? { SUPPORT_EMAIL: SUPPORT, EMAIL_FROM: 'Test <hello@example.com>' }
          : { INTERACTIVE_APPS_ENABLED: interactiveApps },
    };
    intentService = new FeatureIntentService(
      {} as never,
      { currentPlan: async () => plan } as never,
      config as never,
      { allows: async () => builtIn } as never,
    );
    const code = { readFiles: async () => new Map() };
    requirements = new RunRequirements(
      projects as never,
      {} as never,
      config as never,
      code as never,
      intentService,
      { record: async () => undefined } as never,
      {} as never,
      new BackendChooser(
        {
          availableFor: async () => supabase,
          find: async () => null,
          blockedReason: async () => null,
        } as never,
        { allows: async () => builtIn } as never,
        intentService,
        config as never,
        code as never,
        projects as never,
      ),
    );
  });

  /** A new project's first message, as agent-runner.ts runs it: `startProject`, then the guard. */
  async function firstTurn(text: string): Promise<boolean> {
    await requirements.startProject(run, session, project, text, state(), signal, () => {});
    return requirements.guardRequestedBehavior(project, text, state(), writer);
  }

  /** agent-runner.ts's later-turn order: `assessRequest` (skipped when the candidate is already blocked), then the
   * guard. An option or a typed go-ahead approves; `approve` stands for either. */
  async function laterTurn(text: string, approve = false): Promise<boolean> {
    texts = [];
    options = [];
    if (!approve) {
      const candidate = mergeProjectIntent(project.intakeAnswers.intent, text);
      const available = await intentService.availableCapabilities(project.userId);
      if (!blockedRequirements(candidate, available).length)
        await requirements.assessRequest(run, session, project, text, state(), signal, () => {});
    }
    return requirements.guardRequestedBehavior(project, text, state(), writer, approve);
  }

  /** The order form note and the line under the reply, as the build turn gets them. */
  async function storeLines(): Promise<{ note: string; notice: string }> {
    const features: ResolvedFeature[] = await requirements.featuresFor(project, '', true);
    return {
      note: featureBuildNote(features, true) ?? '',
      notice: featureNoticeText(features, SUPPORT) ?? '',
    };
  }

  it('turn 1: builds the menu with an order request form (the store is retired, SX1), and the members area', async () => {
    scripted = TURN_1_MODEL;
    expect(await firstTurn(TURN_1)).toBe(false);
    expect(texts.join('')).not.toContain('not enabled');
    expect(options).toEqual([]);
    expect(project.intakeAnswers.features).toContainEqual(
      expect.objectContaining({ feature: 'store', strength: 'explicit' }),
    );
    const { note, notice } = await storeLines();
    // STORE-REMOVAL-PLAN SX1: no built-in store any more; orders come in through the order request form, and the AI
    // is told never to add the store.
    expect(note).toContain('an order request form');
    expect(note).toContain('never call add_feature with "store"');
    expect(notice).toBe('Orders come in as requests in your Leads inbox.');
    // The members area is built, not swapped for a promotional page.
    const block = intentBlock(project.intakeAnswers.intent!, 'built-in');
    expect(block).toContain('Regulars sign in with email');
    expect(block).not.toContain('go ahead without');
  });

  it('leaves the members area out while our own sign-in and data are off (EXTERNAL-BACKEND-PLAN EB8)', async () => {
    builtIn = false;
    scripted = TURN_1_MODEL;
    expect(await firstTurn(TURN_1)).toBe(true);
    expect(options.flat()).toContain('Build the rest now');
    // The menu and its order request form need none of it.
    expect(await intentService.availableCapabilities('u1')).toEqual(
      expect.arrayContaining(['pages', 'interactive', 'store']),
    );
    expect(await intentService.availableCapabilities('u1')).not.toContain('accounts');
  });

  it('has nothing blocked where the owner’s Supabase can hold it, until they go on without (EB9.4)', async () => {
    builtIn = false;
    supabase = true;
    scripted = TURN_1_MODEL;
    expect(await firstTurn(TURN_1)).toBe(false);
    expect(options).toEqual([]);
    expect(await requirements.waitsForSupabase(project)).toBe(true);
    // "Build the rest now": the members area is left out, and nothing waits for Supabase any more.
    const without = await requirements.guardRequestedBehavior(
      project,
      'Build the rest now',
      state(),
      writer,
      true,
      false,
      true,
    );
    expect(without).toBe(false);
    expect(await requirements.waitsForSupabase(project)).toBe(false);
  });

  it('turn 2: "an order request form instead of online ordering" builds', async () => {
    scripted = TURN_1_MODEL;
    await firstTurn(TURN_1);
    expect(await laterTurn(TURN_2)).toBe(false);
    expect(options).toEqual([]);
  });

  it('turns 3–5: a menu edit never hits a store check, even after an approval', async () => {
    scripted = TURN_1_MODEL;
    await firstTurn(TURN_1);
    // Nothing to leave out, so an approval (an old option clicked) records nothing and changes nothing.
    expect(await laterTurn('Build a promotional website instead', true)).toBe(false);
    expect(project.intakeAnswers.intent!.alternativeApprovedFor).toBeUndefined();
    scripted = [];
    expect(await laterTurn(TURN_4)).toBe(false);
    scripted = GLUTEN_FREE;
    expect(await laterTurn(TURN_5)).toBe(false);
    expect(texts.join('')).toBe('');
  });

  it('a store request steered in mid-run is not blocked (stream.ts path)', async () => {
    scripted = [];
    await firstTurn('Website for a pool cleaning company in Austin.');
    // stream.ts: env.assessRequest(text), then the guard with no approval.
    scripted = [
      {
        id: 'order-cakes',
        description: 'Customers can order online',
        evidence: 'order online',
        capabilities: ['store'],
        essential: true,
      },
    ];
    expect(await laterTurn('Also let customers order chemicals online.')).toBe(false);
  });

  it('a store request on any plan is the order request form (STORE-REMOVAL-PLAN SX1)', async () => {
    plan = 'business';
    const [store] = await intentService.resolve('u1', [
      { feature: 'store', strength: 'explicit', evidence: 'sell online' },
    ]);
    expect(store!.status).toBe('order_form');
    expect(featureNoticeText([store!], SUPPORT)).toBe(
      'Orders come in as requests in your Leads inbox.',
    );
    scripted = TURN_1_MODEL;
    expect(await firstTurn(TURN_1)).toBe(false);
  });

  describe('a feature that really is unavailable (interactive apps off)', () => {
    beforeEach(() => {
      interactiveApps = false;
    });

    it('names the parts, offers to build the rest (the order form still works), and keeps the request', async () => {
      scripted = TURN_1_MODEL;
      expect(await firstTurn(TURN_1)).toBe(true);
      const said = texts.join('');
      expect(said).toBe(
        'I can build most of this now. A few parts aren’t something I can make yet: customers pre-order a custom cake and regulars sign in with email, save favorites, and post to… I can build everything else now and leave them out, and your full request stays saved.',
      );
      expect(said).not.toMatch(/account|deployment|capabilit|enabled/i);
      expect(options).toEqual([['Build the rest now', 'Keep my request and wait']]);
    });

    it('offers a website when nothing else can be built', async () => {
      scripted = [];
      expect(await firstTurn('Create a dating app with matchmaking and a chat feature')).toBe(true);
      expect(texts.join('')).toBe(
        'I can’t build interactive screens, sign-in for your visitors, saving what visitors add, automated steps and live updates yet, so I haven’t started. I can build a website for your idea now without them, and your full request stays saved.',
      );
      expect(options).toEqual([['Build a website without them', 'Keep my request and wait']]);
    });

    it('builds the rest when only part is missing, and a later plain edit does not ask again', async () => {
      interactiveApps = true;
      scripted = [
        ...TURN_1_MODEL,
        {
          id: 'sms-reminders',
          description: 'Text message reminders the day before pickup',
          evidence: 'text reminders',
          capabilities: [],
          essential: true,
        },
      ];
      expect(await firstTurn(TURN_1)).toBe(true);
      expect(texts.join('')).toBe(
        'I can build most of this now. One part isn’t something I can make yet: text message reminders the day before pickup. I can build everything else now and leave it out, and your full request stays saved.',
      );
      expect(options).toEqual([['Build the rest now', 'Keep my request and wait']]);
      expect(await laterTurn('Build the rest now', true)).toBe(false);
      const intent = project.intakeAnswers.intent!;
      expect(intent.approvedRequirementIds).toEqual(['sms-reminders']);
      const block = intentBlock(intent, 'built-in');
      expect(block).toContain(
        'The owner chose to go ahead without: text message reminders the day before pickup.',
      );
      expect(block).toContain('Regulars sign in with email');
      scripted = GLUTEN_FREE;
      expect(await laterTurn(TURN_5)).toBe(false);
      expect(project.intakeAnswers.intent!.alternativeApprovedFor).toBeTruthy();
      // A new part that can't be built asks again, about that part only.
      scripted = [
        {
          id: 'voice',
          description: 'Phone calls answered by a voice bot',
          evidence: 'voice bot',
          capabilities: [],
          essential: true,
        },
      ];
      expect(await laterTurn('Answer phone calls with a voice bot.')).toBe(true);
      expect(texts.join('')).toContain(
        'One part isn’t something I can make yet: phone calls answered by a voice bot.',
      );
    });

    it('a kept request says how to go ahead, without a question loop', async () => {
      scripted = TURN_1_MODEL;
      await firstTurn(TURN_1);
      texts = [];
      options = [];
      expect(
        await requirements.guardRequestedBehavior(project, '', state(), writer, false, true),
      ).toBe(true);
      expect(options).toEqual([]);
      expect(texts.join('')).toContain('Your full request is saved. I haven’t started building');
      expect(texts.join('')).toContain('To go ahead without them, say “Build the rest now”.');
      expect(project.intakeAnswers.intent!.alternativeApprovedFor).toBeUndefined();
      // The typed go-ahead approves (agent-runner.ts: isGoAheadWithout on a kept request).
      expect(await laterTurn('Build the rest now', true)).toBe(false);
      expect(project.intakeAnswers.intent!.approvedRequirementIds).toEqual([
        'cake-preorders',
        'members-area',
      ]);
    });
  });

  describe('what a new project is (meal planner, 2026-11-10)', () => {
    const MEAL =
      'Can you make me a weekly meal planner? I want to save my recipes with their ingredients and get a shopping list.';

    it('builds an app when the assessment says it is a product', async () => {
      scriptedKind = 'product';
      await firstTurn(MEAL);
      expect(project.intakeAnswers.intent).toMatchObject({ kind: 'app', productFirst: true });
    });

    it('still builds an app when the assessment fails, from the words', async () => {
      vi.mocked(callNewProjectAssessment).mockRejectedValueOnce(new Error('timeout'));
      await firstTurn(MEAL);
      expect(project.intakeAnswers.intent).toMatchObject({ kind: 'app', productFirst: true });
    });

    it('keeps a business website a website', async () => {
      scriptedKind = 'website';
      await firstTurn('A website for my bakery in Austin with our menu and opening hours.');
      expect(project.intakeAnswers.intent?.kind).toBe('website');
    });
  });
});
