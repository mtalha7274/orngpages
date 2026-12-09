import { describe, expect, it, vi } from 'vitest';
import { emptyRunToolState, type RunToolState } from '../../tools/ai-sdk-adapter';
import type { LaneTurn, LoopOut } from './build-loop';
import type { RunChecks, SiteCheck } from './checks';
import {
  claimsDone,
  FINISH_STEPS,
  finishRequest,
  firstBuildMessage,
  isRunnerStep,
  notDoneTitles,
  RunFinish,
} from './finish';
import type { LanePass } from './shared';
import type { RunStreamer } from './stream';
import type { ProbeProblem } from '../../../apps/probe/app-probe';
import { closingLines, type ClosingInput } from './summary';

/** BUILDER-ENHANCEMENTS EN15: everything still wrong after the build is fixed in one pass; EN7: a reply can't say
 * "done" while an edit didn't save or the owner's list is open. */

function stateWith(patch: Partial<RunToolState>): RunToolState {
  return { ...emptyRunToolState(), stepsUsed: 4, maxSteps: 4, ...patch };
}

interface Found {
  site?: string[];
  store?: string[][];
  check?: SiteCheck | null;
  /** Each call of the interaction probe, in order (null: nothing ran). */
  probe?: ({ paths: string[]; problems: ProbeProblem[] } | null)[];
}

function setup(state: RunToolState, answer: { text: string; fix?: () => void }, found: Found = {}) {
  const stream = vi.fn<() => Promise<unknown>>(async () => {
    answer.fix?.();
    return { text: answer.text, error: null, responseMessages: [], conversation: [] };
  });
  const store = [...(found.store ?? [])];
  const probes = [...(found.probe ?? [])];
  const checks = {
    siteProblems: vi.fn<() => Promise<string[]>>(async () => found.site ?? []),
    storeJourney: vi.fn<() => Promise<string[]>>(async () => store.shift() ?? []),
    reviewSite: vi.fn<() => Promise<SiteCheck | null>>(async () => found.check ?? null),
    appProbe: vi.fn<() => Promise<{ paths: string[]; problems: ProbeProblem[] } | null>>(
      async () => probes.shift() ?? null,
    ),
  };
  const finish = new RunFinish(
    checks as unknown as RunChecks,
    { stream } as unknown as RunStreamer,
  );
  const writer = { write: vi.fn<() => void>() };
  const turn = {
    run: { id: 'run-1' },
    session: {},
    project: { id: 'p1' },
    resolved: {},
    state,
    env: {},
    writer,
    signal: new AbortController().signal,
    lane: 'build',
    question: false,
  } as unknown as LaneTurn;
  const pass = {
    tools: {},
    thresholds: {},
    built: { messages: [] },
    conversation: [],
  } as unknown as LanePass;
  return { finish, turn, pass, stream, checks, writer };
}

const sentOf = (stream: ReturnType<typeof setup>['stream']) =>
  (stream.mock.calls[0] as unknown as [{ built: { messages: { content: string }[] } }])[0].built
    .messages;

const openList = (): Partial<RunToolState> => ({
  requestList: true,
  plan: [
    { id: 'r1', title: 'Make the header navy', status: 'done' },
    { id: 'r2', title: 'Add a gallery page', status: 'pending' },
  ],
});

const options = { planned: false, review: false, reviewer: null };

describe("a first build's close (dev Connections 2026-11-10)", () => {
  const closing: ClosingInput = {
    finalText: '',
    cutOff: null,
    completedSummaries: [],
    pendingTitles: [],
    usedTools: true,
    changeSucceeded: true,
    mutationHappened: true,
    pendingApproval: false,
    presentedOptions: false,
    changeRequest: true,
    untestedLabels: [],
    unverifiedCount: 0,
    firstBuildIncomplete: false,
    overBudget: false,
  };
  const plan = [
    { id: 'p1', title: 'Build the swipe deck on the Discover screen', status: 'done' as const },
    { id: 'p2', title: 'Add test data, then test the core journeys', status: 'pending' as const },
    { id: 'p3', title: 'Add sample members and matches', status: 'pending' as const },
    { id: 'p4', title: 'Let members block someone', status: 'pending' as const },
  ];

  it('never lists testing or test data as the owner\'s "Not done yet"', () => {
    expect(isRunnerStep('Add test data, then test the core journeys')).toBe(true);
    expect(isRunnerStep('Test sign-in, liking and chat end to end')).toBe(true);
    expect(isRunnerStep('Add sample members and matches')).toBe(true);
    expect(isRunnerStep('Let members block someone')).toBe(false);
    expect(notDoneTitles(stateWith({ plan, requestList: true }))).toEqual([
      'Let members block someone',
    ]);
  });

  it('drops a dangling "Now building it:" and an opening that only says it\'s ready', () => {
    const message =
      "Your dating app is ready to try. Here's what's in it:\n\n**Pages:** Discover, Matches, Chat.\n\nNow building it:";
    expect(firstBuildMessage(message)).toBe(
      "Here's what's in it:\n\n**Pages:** Discover, Matches, Chat.",
    );
    // A first sentence that says more than "ready" stays.
    const summary =
      'Your bakery site is live with a menu, a gallery of your cakes and a contact form for orders. Have a look.';
    expect(firstBuildMessage(summary)).toBe(summary);
    expect(firstBuildMessage('All set.')).toBe('All set.');
  });

  it('says "Not done yet" plainly under code\'s status line, never "Correction:"', () => {
    const lines = closingLines({
      ...closing,
      finalText: "Here's what's in it: a swipe deck, matches and chat.",
      claimedDone: false,
      pendingTitles: ['Let members block someone'],
      mutationHappened: true,
      changeSucceeded: true,
      usedTools: true,
      tryIt: "Try it: like Hassan back. Hassan already likes you, so it's a match.",
    });
    expect(lines.join('\n')).not.toContain('Correction');
    expect(lines.at(-1)).toBe('Not done yet: Let members block someone. Want me to do it now?');
  });
});

describe('claimsDone', () => {
  it('reads a finished claim, not an honest one', () => {
    const state = { completedSummaries: [] };
    expect(claimsDone("All done! I've added the gallery.", state)).toBe(true);
    expect(claimsDone("It's ready to look at.", state)).toBe(true);
    expect(claimsDone("I couldn't add the gallery: the page name is taken.", state)).toBe(false);
    expect(claimsDone("The header is navy. The gallery isn't done yet.", state)).toBe(false);
    expect(claimsDone('', { completedSummaries: ['Made the header navy'] })).toBe(true);
  });
});

describe('RunFinish.finish', () => {
  it('gives one more pass when the reply says done but the last edit did not save', async () => {
    const state = stateWith({
      failedEdit: 'Added a gallery page',
      completedSummaries: ['Made the header navy'],
      changeSucceeded: true,
    });
    const { finish, turn, pass, stream } = setup(state, {
      text: 'The gallery page is added.',
      fix: () => {
        state.failedEdit = null;
        state.changeSetIds.push('v2');
      },
    });
    const out: LoopOut = { failure: null, finalText: "All done, I've added the gallery." };
    await finish.finish(turn, out, pass, options);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(sentOf(stream).at(-1)!.content).toContain("didn't save");
    expect((stream.mock.calls[0] as unknown as [{ stopAfterSave: boolean }])[0].stopAfterSave).toBe(
      true,
    );
    expect(state.maxSteps).toBe(4 + FINISH_STEPS);
    expect(out.finalText).toBe('The gallery page is added.');
    expect(notDoneTitles(state)).toEqual([]);
  });

  it('then the reply lists what is still open as "Not done yet", correcting the claim', async () => {
    const state = stateWith({
      ...openList(),
      failedEdit: 'Added a gallery page',
      changeSucceeded: true,
    });
    const { finish, turn, pass, stream } = setup(state, { text: 'Everything is done.' });
    const out: LoopOut = { failure: null, finalText: 'All done.' };
    await finish.finish(turn, out, pass, options);
    expect(sentOf(stream).at(-1)!.content).toContain('Add a gallery page');
    const titles = notDoneTitles(state);
    // J8: the open item, never the tool's label for the refused edit beside it.
    expect(titles).toEqual(['Add a gallery page']);
    const input: ClosingInput = {
      finalText: out.finalText,
      cutOff: null,
      completedSummaries: ['Made the header navy'],
      pendingTitles: titles,
      claimedDone: claimsDone(out.finalText, state),
      usedTools: true,
      changeSucceeded: true,
      mutationHappened: true,
      pendingApproval: false,
      presentedOptions: false,
      changeRequest: true,
      untestedLabels: [],
      unverifiedCount: 0,
      firstBuildIncomplete: false,
      overBudget: false,
    };
    expect(closingLines(input).at(-1)).toMatch(
      /^Correction: not all of that is finished\. Not done yet: Add a gallery page\./,
    );
  });

  it("fixes the site's, the store's and the review's problems in one call, then tries the store again", async () => {
    const state = stateWith({ mutationHappened: true, changeSucceeded: true });
    const settle = vi.fn<(fixed: boolean, failed: boolean) => Promise<void>>(async () => undefined);
    const { finish, turn, pass, stream, checks } = setup(
      state,
      { text: 'Fixed.', fix: () => state.changeSetIds.push('v3') },
      {
        site: ['src/pages/About.tsx renders no sections.'],
        store: [['The cart button opens nothing.'], []],
        check: {
          problems: [{ severity: 'high', line: '[high] On /: the hero text is unreadable' }],
          high: true,
          files: '--- src/sections/Hero.tsx\nexport default function Hero() {}',
          layouts: ['/: Hero: white headline over a pale photo.'],
          settle,
        },
      },
    );
    const left = await finish.finish(turn, { failure: null, finalText: 'Done.' }, pass, {
      ...options,
      review: true,
    });
    expect(stream).toHaveBeenCalledTimes(1);
    const sent = sentOf(stream).at(-1)!.content;
    expect(sent).toContain('renders no sections');
    expect(sent).toContain('The cart button opens nothing.');
    expect(sent).toContain('the hero text is unreadable');
    expect(sent).toContain('--- src/sections/Hero.tsx');
    expect(sent).toContain('- /: Hero: white headline over a pale photo.');
    expect(settle).toHaveBeenCalledWith(true, false);
    expect(checks.storeJourney).toHaveBeenCalledTimes(2);
    expect(left).toEqual([]);
  });

  describe('the interaction probe', () => {
    const refused: ProbeProblem = {
      path: '/books',
      title: 'Books',
      control: 'Suggest a book',
      kind: 'refused',
      target: { kind: 'collection', name: 'suggestions', method: 'POST' },
      status: 400,
      message: 'suggestedBy must be the id of one of the members',
    };

    it('hands refused saves to the one finish pass and checks them again after the fix', async () => {
      const state = stateWith({ mutationHappened: true, changeSucceeded: true });
      const { finish, turn, pass, stream, checks } = setup(
        state,
        { text: 'Fixed the suggestion form.', fix: () => state.changeSetIds.push('v4') },
        {
          probe: [
            { paths: ['/books'], problems: [refused] },
            { paths: ['/books'], problems: [] },
          ],
        },
      );
      await finish.finish(turn, { failure: null, finalText: 'Done.' }, pass, options);
      expect(stream).toHaveBeenCalledTimes(1);
      expect(sentOf(stream).at(-1)!.content).toContain(
        'On /books, "Suggest a book" was refused by the server (saving a new record in "suggestions"): suggestedBy must be the id of one of the members. Make the page send what the field expects, or change the field.',
      );
      expect(checks.appProbe).toHaveBeenCalledTimes(2);
      expect((checks.appProbe.mock.calls[1] as unknown[])[2]).toEqual({ paths: ['/books'] });
      expect(notDoneTitles(state)).toEqual([]);
    });

    it('lists a save still refused after the fix as "Not done yet", in plain words', async () => {
      const state = stateWith({ mutationHappened: true, changeSucceeded: true });
      const { finish, turn, pass } = setup(
        state,
        { text: 'Fixed.', fix: () => state.changeSetIds.push('v5') },
        {
          probe: [
            { paths: ['/books'], problems: [refused] },
            { paths: ['/books'], problems: [refused] },
          ],
        },
      );
      await finish.finish(turn, { failure: null, finalText: 'Done.' }, pass, options);
      expect(notDoneTitles(state)).toEqual([
        'The "Suggest a book" button on the Books page doesn\'t save yet',
      ]);
    });

    it('runs only after build work that changed something', async () => {
      const state = stateWith({});
      const { finish, turn, pass, checks, stream } = setup(state, { text: '' });
      await finish.finish(turn, { failure: null, finalText: 'Done!' }, pass, options);
      expect(checks.appProbe).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
    });
  });

  it('leaves an honest reply alone, and a finished one', async () => {
    const honest = stateWith({ failedEdit: 'Added a gallery page', changeSucceeded: true });
    const first = setup(honest, { text: '' });
    await first.finish.finish(
      first.turn,
      { failure: null, finalText: "I couldn't save the gallery page." },
      first.pass,
      options,
    );
    expect(first.stream).not.toHaveBeenCalled();
    const second = setup(stateWith({}), { text: '' });
    await second.finish.finish(
      second.turn,
      { failure: null, finalText: 'Done!' },
      second.pass,
      options,
    );
    expect(second.stream).not.toHaveBeenCalled();
  });

  it("a planned build is held by an unsaved edit, and its reply stays the build's", async () => {
    const state = stateWith({ failedEdit: 'Built the shop page' });
    const { finish, turn, pass, stream } = setup(state, {
      text: 'Saved the shop.',
      fix: () => state.changeSetIds.push('v2'),
    });
    const out: LoopOut = { failure: null, finalText: 'Your shop is ready.' };
    await finish.finish(turn, out, pass, { ...options, planned: true });
    expect((stream.mock.calls[0] as unknown as [{ hideText: boolean }])[0].hideText).toBe(true);
    expect(out.finalText).toBe('Your shop is ready.');
  });
});

describe('K3.6 the finish pass after code set the app up for real', () => {
  const found = { site: [], store: [], open: [], failedEdit: null, check: null };

  it('names the files code rewrote, so the model reads them before editing', () => {
    const text = finishRequest({ ...found, open: ['Add a tool'], madeReal: ['app/schema.json'] });
    expect(text).toContain('rewrote app/schema.json');
    expect(text).toContain('read_file');
    expect(finishRequest({ ...found, open: ['Add a tool'] })).not.toContain('rewrote');
  });
});
