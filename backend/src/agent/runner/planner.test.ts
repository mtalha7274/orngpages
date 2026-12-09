import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import type { ModelFactory } from '../../ai/model.factory';
import { SiteSettingsSchema } from '@repo/shared';
import {
  ownerFactsForm,
  parseCatalog,
  parsePlannerAnswer,
  planFirstBuild,
  plannedStepsNote,
  plannerBriefNote,
} from './planner';

const USAGE = {
  inputTokens: { total: 1_500, noCache: 1_500, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 900, text: 900, reasoning: 0 },
};

function modelsAnswering(text: string, seen: { prompt?: unknown } = {}): ModelFactory {
  const model = new MockLanguageModelV3({
    doStream: (options) => {
      seen.prompt = options.prompt;
      return Promise.resolve({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start' as const, id: 't' },
            ...text.match(/[\s\S]{1,12}/g)!.map((delta) => ({
              type: 'text-delta' as const,
              id: 't',
              delta,
            })),
            { type: 'text-end' as const, id: 't' },
            {
              type: 'finish' as const,
              finishReason: { unified: 'stop' as const, raw: 'stop' },
              usage: USAGE,
            },
          ],
        }),
      });
    },
  });
  return {
    create: () => ({ model, modelId: 'anthropic/claude-sonnet-5.5', providerOptions: undefined }),
  } as unknown as ModelFactory;
}

const BRIEF = `# Blue Lagoon Pools (Austin): brief\n${'**Customers:** Austin homeowners with a pool. '.repeat(8)}`;

describe('planFirstBuild (FOLLOW-THROUGH-PLAN T6)', () => {
  it('returns the brief without a copied code fence, priced at the planner model', async () => {
    const seen: { prompt?: unknown } = {};
    const result = await planFirstBuild(modelsAnswering(`\`\`\`\n${BRIEF}\n\`\`\``, seen), {
      message: 'pool cleaning in Austin',
      notes: ['Read from bluelagoon.example: weekly cleaning, repairs.'],
      directions: ['warm editorial', 'crisp Swiss minimal'],
    });
    expect(result.brief).toBe(BRIEF.trim());
    expect(result.usage.costUsd).toBeCloseTo((1_500 * 2 + 900 * 10) / 1e6);
    const sent = JSON.stringify(seen.prompt);
    expect(sent).toContain('warm editorial');
    expect(sent).toContain('weekly cleaning, repairs');
    expect(sent).toContain('pool cleaning in Austin');
  });

  it('gives no brief for an answer too short to be one', async () => {
    const result = await planFirstBuild(modelsAnswering('Sorry, I can’t help.'), {
      message: 'nail salon',
      notes: [],
      directions: ['luxe monochrome', 'playful rounded'],
    });
    expect(result.brief).toBeNull();
  });

  it('plans a working MVP using capabilities without sending the builder API manual', async () => {
    const seen: { prompt?: unknown } = {};
    await planFirstBuild(modelsAnswering(BRIEF, seen), {
      message: 'Build a dating app with matching and chat',
      notes: ['Original requirements: matching and chat. Interactive apps enabled.'],
      directions: ['warm editorial', 'vivid modern'],
    });
    const sent = JSON.stringify(seen.prompt);
    expect(sent).toContain('working MVP');
    expect(sent).toContain('beautiful, finished-looking UI');
    expect(sent).toContain('Project capabilities');
    expect(sent).toContain('matching and chat');
    expect(sent).toContain('transactional declarative actions');
    expect(sent).toContain('plus one final check');
    expect(sent).not.toContain('The kit, exactly');
    expect(sent).not.toContain('useRecords(');
  });

  it('tells the build lane to follow it', () => {
    expect(plannerBriefNote(BRIEF)).toContain('follow it');
    expect(plannerBriefNote(BRIEF)).toContain(BRIEF);
  });

  it('splits a v2 answer into the owner plan, the steps and the brief (BUILD-DEPTH-PLAN BD1.2)', () => {
    const parsed = parsePlannerAnswer(
      [
        '<plan>',
        "I'll build CoreParts, a PC parts store — dark and bold.",
        '**Pages:** Home, Shop, Cart, Checkout',
        '</plan>',
        '<steps>',
        '1. Set the look: colours and fonts',
        '2) **Build the home page**',
        'not a step',
        '3. Set up the shop with 8 sample products.',
        '</steps>',
        '<brief>',
        BRIEF,
        '</brief>',
      ].join('\n'),
    );
    expect(parsed.steps).toEqual([
      'Set the look: colours and fonts',
      'Build the home page',
      'Set up the shop with 8 sample products',
    ]);
    expect(parsed.plan).toContain('PC parts store, dark and bold');
    expect(parsed.brief).toBe(BRIEF.trim());
  });

  it('streams the owner plan text as it is written (CHAT-PANEL-PLAN CP2.5)', async () => {
    const seen: string[] = [];
    const answer = `<plan>\nI'll build a shop for PC parts, dark and sleek.\n**Pages:** Home, Shop\n\n**Look:** dark, one cyan accent\n</plan>\n<steps>\n1. One\n2. Two\n3. Three\n</steps>\n<brief>\n${BRIEF}\n</brief>`;
    const result = await planFirstBuild(
      modelsAnswering(answer),
      { message: 'pc parts', notes: [], directions: ['a', 'b'] },
      undefined,
      (text) => seen.push(text),
    );
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(
      "I'll build a shop for PC parts, dark and sleek.\n**Pages:** Home, Shop\n\n**Look:** dark, one cyan accent",
    );
    expect(seen.every((text) => !text.includes('<'))).toBe(true);
    expect(result.steps).toEqual(['One', 'Two', 'Three']);
  });

  it('treats an answer without blocks as a brief with no steps', () => {
    expect(parsePlannerAnswer(BRIEF)).toEqual({
      brief: BRIEF.trim(),
      plan: null,
      steps: [],
      questions: [],
      catalog: null,
    });
  });

  it('reads the questions block (PLAN-MODE-PLAN PM3), with unique answer ids and one recommended answer', () => {
    const answer = `<questions>\n1. How should customers pay?\n- Card online (recommended)\n- Cash on pickup\n2. Only one answer?\n- Yes\n3. Delivery?\n- Pickup only\n- Local delivery (recommended)\n</questions>`;
    expect(parsePlannerAnswer(answer).questions).toEqual([
      {
        question: 'How should customers pay?',
        options: [
          { id: 'q1a', label: 'Card online', recommended: true },
          { id: 'q1b', label: 'Cash on pickup' },
        ],
      },
      {
        question: 'Delivery?',
        options: [
          { id: 'q3a', label: 'Pickup only' },
          { id: 'q3b', label: 'Local delivery', recommended: true },
        ],
      },
    ]);
  });
});

describe('plannedStepsNote', () => {
  const steps = [
    { id: 'p1', title: 'Set up accounts and profiles' },
    { id: 'p2', title: 'Test the core journeys' },
  ];
  it("leaves a website's check to the runner", () => {
    const note = plannedStepsNote(steps, 'p2');
    expect(note).toContain('which is done for you afterwards');
    expect(note).not.toContain('verify_project');
  });
  it('has an app test itself with verify_project and tick the step', () => {
    const note = plannedStepsNote(steps, 'p2', true);
    expect(note).not.toContain('done for you');
    expect(note).toContain('p2: Test the core journeys');
    expect(note).toMatch(/verify_project.*tick p2 once they pass/);
  });
});

describe("a new store's sample catalog (BUILDER-ENHANCEMENTS EN11)", () => {
  it('reads the catalog block after the brief, and keeps it out of the brief', () => {
    const answer = parsePlannerAnswer(
      [
        '<plan>A shop.</plan>',
        '<steps>\n1. Write the shop\n2. Style the product page\n3. Check every page on phone and desktop\n</steps>',
        '<brief>Customers build gaming PCs.</brief>',
        '<catalog>',
        '{"categories":[{"name":"Graphics cards","photo":"graphics card","products":[{"name":"RTX 4070","price":59900,"description":"Fast."},{"name":"No price"}]},{"name":"Empty","products":[]}]}',
        '</catalog>',
      ].join('\n'),
    );
    expect(answer.brief).toBe('Customers build gaming PCs.');
    expect(answer.catalog).toEqual({
      categories: [
        {
          name: 'Graphics cards',
          photo: 'graphics card',
          products: [{ name: 'RTX 4070', price: 59900, description: 'Fast.' }],
        },
      ],
    });
  });

  it('is null when missing or unreadable, so the build fills the shop itself', () => {
    expect(parseCatalog(null)).toBeNull();
    expect(parseCatalog('not json')).toBeNull();
    expect(parseCatalog('{"categories":[]}')).toBeNull();
  });
});

describe('ownerFactsForm (EN15)', () => {
  const brief =
    '1. Customers: families.\n7. Owner facts: phone, opening hours and delivery areas; Instagram if they have one.\n';
  it("makes the details form from the brief's owner facts, leaving out what the settings know", () => {
    const settings = SiteSettingsSchema.parse({
      businessName: 'Crumbs',
      phone: '+44 20 7946 0000',
    });
    const form = ownerFactsForm(brief, settings, 'run1', { store: true })!;
    expect(form.formId).toBe('details-run1');
    expect(form.fields.map((field) => field.key)).toEqual([
      'hours',
      'serviceArea',
      'instagram',
      'bankDetails',
    ]);
    expect(ownerFactsForm('1. Customers: families.', settings, 'run1')).toBeNull();
  });
});
