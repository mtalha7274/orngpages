import { describe, expect, it } from 'vitest';
import {
  activeRequirements,
  decideProductFirst,
  isProductFirst,
  blockedRequirements,
  effectiveKind,
  intentBlock,
  isGoAheadWithout,
  mergeProjectIntent,
  projectIntent,
  ProjectIntentSchema,
  requirementLabel,
  requirementsRevision,
  isImplementationFollowUp,
} from './requirements';
import { AppActionsSchema, AppAuthSchema } from './runtime';
import { AppSchemaSchema } from './schema';
import { evaluateRule, loadRule, compileRuleToSql } from './rules';
import { matchAppRoute, SiteManifestSchema } from '../code';

const REQUEST =
  'Can you please create a dating app for me, the app will have a matching feature and a chat feature';
describe('original behavior contract', () => {
  it.each(["I can't see anything", 'The preview is blank', 'Continue building my app'])(
    '%s is feedback about existing work',
    (request) => {
      expect(isImplementationFollowUp(request)).toBe(true);
      expect(projectIntent(request).requirements).toEqual([]);
    },
  );
  it('recovers a saved false blocker without discarding unfamiliar behavior', () => {
    const saved = projectIntent(REQUEST);
    saved.requirements.push(
      {
        id: 'bad',
        evidence: "I can't see anything",
        description: 'Resolve blank preview',
        capabilities: [],
        essential: true,
      },
      {
        id: 'sms',
        evidence: 'Send SMS alerts',
        description: 'Send SMS alerts',
        capabilities: [],
        essential: true,
      },
    );
    const recovered = mergeProjectIntent(saved, 'Continue building my app');
    expect(recovered.requirements.map((r) => r.id)).toEqual(['requested-behavior', 'sms']);
    expect(blockedRequirements(recovered, true).map((r) => r.id)).toEqual(['sms']);
    expect(isImplementationFollowUp('Continue building my app and add SMS alerts')).toBe(false);
    // The SEO page's "Fix with AI": content fixes, never an unsupported feature that holds the chat.
    expect(
      isImplementationFollowUp('Fix these for Google:\n- Add my phone number to the footer.'),
    ).toBe(true);
    expect(isImplementationFollowUp('Fix these for Google')).toBe(false);
    expect(
      projectIntent('Continue building my app and add live chat').requirements.length,
    ).toBeGreaterThan(0);
  });
  it('keeps the exact MatchMate request and requires working capabilities', () => {
    const intent = projectIntent(REQUEST);
    expect(intent.originalRequest).toBe(REQUEST);
    expect(intent.requirements[0]?.capabilities).not.toContain('store');
    expect(intent.kind).toBe('app');
    expect(intent.requirements[0]?.capabilities).toEqual(
      expect.arrayContaining(['interactive', 'accounts', 'data', 'actions', 'realtime']),
    );
    expect(blockedRequirements(intent, false)).toHaveLength(1);
    expect(blockedRequirements(intent, true)).toHaveLength(0);
  });
  it.each([
    'Build a task manager app',
    'Create a customer portal with private files',
    'A directory where users can add listings',
  ])('recognizes reusable primitives for %s', (request) => {
    expect(projectIntent(request).requirements.length).toBeGreaterThan(0);
  });
  it.each([
    'Make the colors match my brand',
    'I approve this design',
    'Add our team members',
    'Keep my email private',
    'Change the Send message button text',
    'Upload my new logo',
  ])('does not invent app capabilities for %s', (request) => {
    expect(projectIntent(request).kind).toBe('website');
  });
  it('preserves unknown model requirements and blocks a guessed implementation', () => {
    const intent = projectIntent('My unusual idea', [
      {
        id: 'custom',
        description: 'Unrecognized behavior',
        evidence: 'unusual idea',
        capabilities: [],
        essential: true,
      },
    ]);
    expect(blockedRequirements(intent, true).map((r) => r.id)).toEqual(['custom']);
  });
  it('keeps the original when a later request or model brief changes', () => {
    const first = projectIntent(REQUEST);
    const next = mergeProjectIntent(first, 'Add private file uploads');
    expect(next.originalRequest).toBe(REQUEST);
    expect(next.requirements).toHaveLength(2);
    expect(mergeProjectIntent(next, 'Add private file uploads').requirements).toHaveLength(2);
  });
  it('does not let model classifications suppress detected essential capabilities', () => {
    const intent = projectIntent(REQUEST, [
      {
        id: 'requested-behavior',
        description: 'A brochure',
        evidence: 'A brochure',
        capabilities: ['pages'],
        essential: false,
      },
    ]);
    expect(intent.requirements[0]?.essential).toBe(true);
    expect(intent.requirements[0]?.capabilities).toContain('realtime');
    expect(blockedRequirements(intent, false)).toHaveLength(1);
  });
  it('retains every requirement across long projects and merges additional capabilities', () => {
    let intent = projectIntent('Original website');
    for (let i = 0; i < 110; i++)
      intent = mergeProjectIntent(intent, `Request ${i}`, [
        {
          id: `req-${i}`,
          description: `Behavior ${i}`,
          evidence: `Request ${i}`,
          capabilities: ['pages'],
          essential: true,
        },
      ]);
    intent = mergeProjectIntent(intent, 'Extend behavior 0', [
      {
        id: 'req-0',
        description: 'Behavior 0',
        evidence: 'Extend behavior 0',
        capabilities: ['accounts'],
        essential: true,
      },
    ]);
    expect(intent.requirements).toHaveLength(110);
    expect(new Set(intent.requirements.map((r) => r.id)).size).toBe(110);
    expect(intent.requests).toHaveLength(112);
    expect(intent.requirements[0]?.capabilities).toEqual(['pages', 'accounts']);
  });
  it('keeps existing built-in stores independent from the expanded runtime', () => {
    const intent = projectIntent('Create a store selling computer parts');
    expect(intent.kind).toBe('website');
    expect(blockedRequirements(intent, ['pages', 'store'])).toEqual([]);
    expect(blockedRequirements(intent, ['pages'])).toHaveLength(1);
  });
  it('requires explicit alternative approval and invalidates it on new app behavior', () => {
    const intent = { ...projectIntent(REQUEST), alternativeApprovedFor: REQUEST };
    expect(blockedRequirements(intent, false)).toEqual([]);
    expect(
      blockedRequirements(mergeProjectIntent(intent, 'Add accounts'), false).length,
    ).toBeGreaterThan(0);
  });
  it('retains a keep decision through status questions but not new requirements', () => {
    const original = projectIntent(REQUEST);
    const kept = ProjectIntentSchema.parse({
      ...original,
      keptRequirementsFor: requirementsRevision(original),
    });
    const followUp = mergeProjectIntent(kept, 'Are you building it?');
    expect(requirementsRevision(followUp)).toBe(kept.keptRequirementsFor);
    expect(blockedRequirements(followUp, false)).toHaveLength(1);
    expect(blockedRequirements(followUp, true)).toEqual([]);
    expect(requirementsRevision(mergeProjectIntent(followUp, 'Add private file uploads'))).not.toBe(
      kept.keptRequirementsFor,
    );
  });
  it('accepts an explicitly requested app marketing site as a website', () => {
    expect(projectIntent('Build a landing page for my dating app').kind).toBe('website');
  });
  it('tracks a request for both a website and working app behavior', () => {
    const intent = projectIntent('Build a website with visitor accounts');
    expect(intent.kind).toBe('mixed');
    expect(mergeProjectIntent(intent, 'Add live chat').kind).toBe('mixed');
    expect(blockedRequirements(intent, false)).toHaveLength(1);
  });
});

describe('managed runtime contracts', () => {
  it('rejects reserved owner roles and missing default roles', () => {
    expect(AppAuthSchema.safeParse({ version: 1, roles: ['owner'] }).success).toBe(false);
    expect(AppAuthSchema.safeParse({ version: 1, roles: ['staff'] }).success).toBe(false);
  });
  it('rejects recursive and missing action steps', () => {
    const action = {
      input: {},
      roles: ['member'],
      // oxlint-disable-next-line unicorn/no-thenable -- This is declarative branch data.
      steps: { again: { op: 'if', value: true, then: ['again'] } },
      run: ['again'],
    };
    expect(AppActionsSchema.safeParse({ version: 1, actions: { loop: action } }).success).toBe(
      false,
    );
    expect(
      AppActionsSchema.safeParse({ version: 1, actions: { loop: { ...action, run: ['missing'] } } })
        .success,
    ).toBe(false);
  });
  it('validates a heavily reused bounded action graph without expanding every path', () => {
    const steps: Record<string, { op: 'if' | 'assert'; value: boolean; then?: string[] }> = {};
    for (let i = 0; i < 7; i++)
      steps[`step${i}`] = {
        op: 'if',
        value: true,
        // oxlint-disable-next-line unicorn/no-thenable -- This is declarative branch data.
        then: Array.from({ length: 30 }, () => `step${i + 1}`),
      };
    steps.step7 = { op: 'assert', value: true };
    expect(
      AppActionsSchema.safeParse({
        version: 1,
        actions: { bounded: { input: {}, steps, run: ['step0'] } },
      }).success,
    ).toBe(true);
  });
  it('supports caller-aware rules on user data while preserving content restrictions', () => {
    const schema = AppSchemaSchema.parse({
      version: 1,
      collections: {
        tasks: {
          label: 'Tasks',
          kind: 'user-data',
          fields: { ownerId: { type: 'text' }, title: { type: 'text' } },
          rules: {
            list: 'ownerId == auth.id',
            create: 'signedIn && data.ownerId == auth.id',
            update: "ownerId == auth.id && !changed('ownerId')",
          },
        },
      },
    });
    const col = schema.collections.tasks!,
      row = {
        id: '00000000-0000-7000-8000-000000000001',
        data: { ownerId: 'a', title: 'A' },
        stock: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    const caller = {
      isOwner: false,
      auth: { id: 'a', role: 'member' },
      data: { ownerId: 'a', title: 'B' },
      now: new Date(),
    };
    const rule = loadRule(col.rules.update!, 'update', col);
    expect(evaluateRule(rule, col, row, caller)).toBe(true);
    expect(evaluateRule(rule, col, row, { ...caller, data: { ownerId: 'b' } })).toBe(false);
    expect(
      evaluateRule(loadRule(col.rules.list!, 'list', col), col, row, { ...caller, auth: null }),
    ).toBe(false);
    expect(compileRuleToSql(rule, col, caller, { alias: 'r' }).params).toContain('a');
  });
  it('matches exact app routes before parameters and protects reserved routes', () => {
    const manifest = SiteManifestSchema.parse({
      name: 'Tasks',
      pages: [
        { path: '/', file: 'src/pages/Home.tsx', title: 'Home' },
        {
          path: '/tasks/:id',
          file: 'src/pages/Task.tsx',
          title: 'Task',
          render: 'app',
          access: 'signed-in',
        },
        { path: '/tasks/new', file: 'src/pages/New.tsx', title: 'New', render: 'app' },
      ],
    });
    expect(matchAppRoute(manifest, '/tasks/new')?.page.title).toBe('New');
    expect(matchAppRoute(manifest, '/tasks/123')?.params).toEqual({ id: '123' });
    expect(
      SiteManifestSchema.safeParse({
        ...manifest,
        pages: [{ ...manifest.pages[0], path: '/_api/private' }],
      }).success,
    ).toBe(false);
  });
});

describe('requirementLabel', () => {
  it('names a requirement in a few words the owner can read in a sentence', () => {
    expect(requirementLabel('Matching feature: browse or swipe through other members.')).toBe(
      'matching feature',
    );
    expect(
      requirementLabel(
        'Members sign up and build a dating profile with photos, age, bio, interests, and what they are looking for.',
      ),
    ).toBe('members sign up and build a dating profile with photos…');
  });
});

const base = () =>
  projectIntent('Bakery site with a members area where regulars sign in', [
    {
      id: 'bake-wall',
      description: 'Members post photos to a Bake wall',
      evidence: 'Bake wall',
      capabilities: ['accounts', 'files'],
      essential: true,
    },
  ]);

describe('approvals that leave parts out (fix/store-intent)', () => {
  it('checks only requirements added after the approval, and keeps it through later edits', () => {
    const intent = base();
    const approved = {
      ...intent,
      alternativeApprovedFor: intent.originalRequest,
      approvedRequirementIds: blockedRequirements(intent, ['pages', 'store']).map((r) => r.id),
    };
    expect(blockedRequirements(approved, ['pages', 'store'])).toEqual([]);
    const menuEdit = mergeProjectIntent(approved, 'Add a gluten-free section to the menu', [
      {
        id: 'gf',
        description: 'Gluten-free menu section',
        evidence: 'gluten-free',
        capabilities: ['pages'],
        essential: true,
      },
    ]);
    expect(menuEdit.alternativeApprovedFor).toBe(intent.originalRequest);
    expect(blockedRequirements(menuEdit, ['pages', 'store'])).toEqual([]);
    const newApp = mergeProjectIntent(menuEdit, 'Add live chat between members');
    expect(blockedRequirements(newApp, ['pages', 'store']).map((r) => r.description)).toEqual([
      'Add live chat between members',
    ]);
  });

  it('an approval saved before approvedRequirementIds still parses and covers what it had', () => {
    const intent = base();
    const legacy = ProjectIntentSchema.parse({
      ...intent,
      alternativeApprovedFor: intent.originalRequest,
    });
    expect(legacy.approvedRequirementIds).toBeUndefined();
    expect(blockedRequirements(legacy, false)).toEqual([]);
    expect(effectiveKind(legacy)).toBe('website');
    const later = mergeProjectIntent(legacy, 'Add a gluten-free section to the menu', [
      {
        id: 'gf',
        description: 'Gluten-free menu section',
        evidence: 'gluten-free',
        capabilities: ['pages'],
        essential: true,
      },
    ]);
    expect(later.alternativeApprovedFor).toBe(intent.originalRequest);
    expect(later.approvedRequirementIds).toEqual(intent.requirements.map((r) => r.id));
    expect(blockedRequirements(later, false)).toEqual([]);
    expect(activeRequirements(later).map((r) => r.id)).toEqual(['req-3']);
  });

  it('stays an app when only part was left out, and the prompt says what to leave out', () => {
    const intent = {
      ...base(),
      alternativeApprovedFor: 'x',
      approvedRequirementIds: ['bake-wall'],
    };
    expect(effectiveKind(intent)).toBe(intent.kind);
    const block = intentBlock(intent, 'built-in');
    expect(block).toContain(
      'The owner chose to go ahead without: members post photos to a Bake wall.',
    );
    expect(block).toContain('Build everything else they asked for and leave those parts out');
    expect(block).not.toContain('promotional website');
  });

  it.each([
    ['Build the rest now', true],
    ['ok, build the rest now', true],
    ['Build a website without it', true],
    ['go ahead without them', true],
    ['Build the rest of the menu page', false],
    ['Build a website for my bakery', false],
  ])('%s → go-ahead %s', (text, expected) => {
    expect(isGoAheadWithout(text)).toBe(expected);
  });
});

const decide = (text: string) => decideProductFirst(projectIntent(text), text);

describe('decideProductFirst (BUILDER-ENHANCEMENTS EN16)', () => {
  it('builds products first: an app, a store, a tool or a booking system', () => {
    expect(decide('Can you please create a store for me to sell gaming pc parts')).toBe(true);
    expect(decide('A dating app with matching and chat')).toBe(true);
    expect(decide('A tip calculator for restaurants')).toBe(true);
    expect(decide('A salon where clients can book appointments online')).toBe(true);
  });

  it('keeps a business website on its landing page and contact form', () => {
    expect(decide('A website for my pool cleaning business in Austin')).toBe(false);
    expect(decide('A bakery in Leeds')).toBe(false);
    expect(isProductFirst(undefined)).toBe(false);
    expect(isProductFirst({ ...projectIntent('a store'), productFirst: true })).toBe(true);
  });
});
