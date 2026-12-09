import { describe, expect, it } from 'vitest';
import {
  ADMITS_FAILURE_RE,
  CHANGE_CLAIM_RE,
  cutOffText,
  handOffNote,
  isChangeRequest,
  notDoneText,
} from './guardrails';

describe('ADMITS_FAILURE_RE', () => {
  it('recognizes a reply that already says it could not do it', () => {
    expect(
      ADMITS_FAILURE_RE.test("I'm sorry, but I was unable to change the background colors"),
    ).toBe(true);
    expect(ADMITS_FAILURE_RE.test("I've updated the headline.")).toBe(false);
  });
});

describe('CHANGE_CLAIM_RE', () => {
  it.each([
    "I've updated the colors",
    'I updated the main headline for you.',
    'I adjusted the colors for the hero section',
    "I've tweaked the footer",
    'I just changed your headline',
  ])('catches a claimed change: %s', (text) => {
    expect(CHANGE_CLAIM_RE.test(text)).toBe(true);
  });

  it.each(['I can adjust it if you like', 'Want me to update it?', 'Should I change the photo?'])(
    'leaves offers and questions alone: %s',
    (text) => {
      expect(CHANGE_CLAIM_RE.test(text)).toBe(false);
    },
  );
});

describe('isChangeRequest (act first, v4)', () => {
  it('treats requests, including polite questions and "you pick", as change requests', () => {
    expect(isChangeRequest('Change the whole website design,')).toBe(true);
    expect(isChangeRequest('You can pick everything')).toBe(true);
    expect(isChangeRequest("I don't like it")).toBe(true);
    expect(isChangeRequest('Can you make the colors warmer?')).toBe(true);
    expect(isChangeRequest('Can you please create me a dating app with matching and chat')).toBe(
      true,
    );
  });

  it('leaves real questions alone', () => {
    expect(isChangeRequest('Who contacted me this week?')).toBe(false);
    expect(isChangeRequest('What colors does my site use?')).toBe(false);
    expect(isChangeRequest('thanks!')).toBe(false);
    expect(isChangeRequest('Please never use purple anywhere.')).toBe(false);
    expect(isChangeRequest('From now on, keep the tone friendly')).toBe(false);
  });
});

describe('follow-through texts (FOLLOW-THROUGH-PLAN T1.4, T1.1a)', () => {
  it('a cut-off says what is still undone, not just that it took too long', () => {
    const text = cutOffText('turn_time', ['Updated your email'], ['Privacy policy page']);
    expect(text).toContain("Here's what I'd done: Updated your email.");
    expect(text).toContain('Not done yet: Privacy policy page.');
  });

  it('says steps were not checked off, not that they are undone, when a build stopped after saving work', () => {
    expect(notDoneText(['Build the profile screen'])).toBe(
      'Not done yet: Build the profile screen. Want me to do it now?',
    );
    expect(notDoneText(['Build the profile screen', 'Test it'], true)).toBe(
      'I stopped before checking off: Build the profile screen; Test it. What I saved is in your preview, so some of these may already work. Want me to finish and test them?',
    );
  });

  it('the hand-off names what is done and what is left', () => {
    const note = handOffNote(['Updated your email'], ['Privacy policy page', 'Terms page']);
    expect(note).toContain("Already done this turn: Updated your email. Don't redo these.");
    expect(note).toContain('Still to do: Privacy policy page; Terms page.');
  });
});
