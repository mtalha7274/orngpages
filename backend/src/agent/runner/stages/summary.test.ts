import { describe, expect, it } from 'vitest';
import { CHANGE_CLAIM_CORRECTION, EMPTY_REPLY_FALLBACK, NO_CHANGE_FALLBACK } from '../guardrails';
import {
  type ClosingInput,
  closingLines,
  FIRST_BUILD_INCOMPLETE_TEXT,
  outcomeLabel,
  type OutcomeInput,
  untestedText,
} from './summary';

const base: ClosingInput = {
  finalText: 'The banner is navy now.',
  cutOff: null,
  completedSummaries: ['Made the banner navy'],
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

describe('closingLines (PRODUCT-REVIEW §2.1)', () => {
  it('adds nothing under a reply that did what it says', () => {
    expect(closingLines(base)).toEqual([]);
  });

  it('a planned build with no summary says its steps, never the raw change list (golden runs, 2026-10-23)', () => {
    const repeated = {
      ...base,
      finalText: '',
      completedSummaries: ['Added 5 sample products', 'Added 5 sample products'],
    };
    expect(
      closingLines({ ...repeated, doneSteps: ['Turn on the store', 'Add 20 sample cakes'] }),
    ).toEqual(["It's ready. Here's what I did:\n- Turn on the store\n- Add 20 sample cakes"]);
    expect(closingLines(repeated)).toEqual(['Done: Added 5 sample products.']);
  });

  it('never ends in silence', () => {
    expect(closingLines({ ...base, finalText: '', usedTools: false })).toEqual([
      EMPTY_REPLY_FALLBACK,
    ]);
    expect(closingLines({ ...base, finalText: '' })).toEqual(['Done: Made the banner navy.']);
    expect(
      closingLines({
        ...base,
        finalText: '',
        completedSummaries: [],
        changeSucceeded: false,
        mutationHappened: false,
      }),
    ).toEqual([NO_CHANGE_FALLBACK]);
  });

  it('J8: an unsaved first build gets one plain line, never a fallback or a refused label', () => {
    const unsaved = "Your app isn't ready yet. Press Continue and I'll pick it up from there.";
    expect(
      closingLines({
        ...base,
        finalText: '',
        completedSummaries: [],
        changeSucceeded: false,
        mutationHappened: false,
        changeRequest: false,
        pendingTitles: ["The last change you asked for (it didn't save)"],
        firstBuildIncomplete: true,
        firstBuildUnsaved: unsaved,
      }),
    ).toEqual([unsaved]);
  });

  it('J8: a question it looked into but never answered is not asked to be said another way', () => {
    const lines = closingLines({
      ...base,
      finalText: '',
      completedSummaries: [],
      changeSucceeded: false,
      mutationHappened: false,
      changeRequest: false,
    });
    expect(lines).not.toContain(EMPTY_REPLY_FALLBACK);
  });

  it('J8: the Try it line follows the reply', () => {
    expect(closingLines({ ...base, tryIt: 'Try it: swipe.' })).toEqual(['Try it: swipe.']);
  });

  it('corrects a claimed change no tool made', () => {
    expect(
      closingLines({
        ...base,
        finalText: "I've changed the banner to navy.",
        completedSummaries: [],
        changeSucceeded: false,
        mutationHappened: false,
      }),
    ).toEqual([CHANGE_CLAIM_CORRECTION]);
  });

  it('lists what is still undone and untested, unless the turn waits on the owner', () => {
    const lines = closingLines({
      ...base,
      pendingTitles: ['Terms page'],
      untestedLabels: ['matching'],
      unverifiedCount: 1,
    });
    expect(lines[0]).toBe(untestedText(['matching']));
    expect(lines[1]).toContain('Terms page');
    expect(
      closingLines({ ...base, pendingTitles: ['Terms page'], presentedOptions: true }),
    ).toEqual([]);
    expect(closingLines({ ...base, firstBuildIncomplete: true })).toEqual([
      FIRST_BUILD_INCOMPLETE_TEXT,
    ]);
  });
});

const done: OutcomeInput = {
  chargeOk: true,
  status: 'COMPLETED',
  cutOff: false,
  pendingApproval: false,
  presentedOptions: false,
  unverified: false,
  firstBuildIncomplete: false,
  pendingItems: false,
  mutationHappened: true,
  question: false,
};

describe('outcomeLabel', () => {
  it('labels a turn by how it ended, most important first', () => {
    expect(outcomeLabel(done)).toBe('done');
    expect(outcomeLabel({ ...done, chargeOk: false, status: 'FAILED' })).toBe('out_of_credits');
    expect(outcomeLabel({ ...done, status: 'INTERRUPTED' })).toBe('stopped');
    expect(outcomeLabel({ ...done, cutOff: true, pendingItems: true })).toBe('cut_off');
    expect(outcomeLabel({ ...done, pendingItems: true })).toBe('partly_done');
    expect(outcomeLabel({ ...done, mutationHappened: false, question: true })).toBe('answered');
    expect(outcomeLabel({ ...done, mutationHappened: false })).toBe('no_change');
  });
});
