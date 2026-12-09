import { describe, expect, it } from 'vitest';
import {
  CONTINUE_FIRST_BUILD_ID,
  firstBuildStatusLine,
  heldScreensText,
  isNothingShowing,
  isStatusQuestion,
  resumesFirstBuild,
  statusAnswer,
  unsavedFirstBuildText,
} from './status-answers';

describe("a first build's status line (J8)", () => {
  it('says there is more to finish only when something is left to list', () => {
    expect(firstBuildStatusLine('app', 'ready')).toBe('Your app is ready to try.');
    expect(firstBuildStatusLine('app', 'untested')).toBe(
      'Your app is in your preview, ready to try.',
    );
    expect(firstBuildStatusLine('app', 'unfinished')).toBe(
      'Your app is in your preview, with a few things still to finish.',
    );
  });
});

describe('status questions answered by code (J11)', () => {
  it('knows a question about the run from a change to it', () => {
    for (const text of [
      'Why its taking too long',
      'is it done?',
      'any update?',
      'how much longer',
      'status',
      'are you stuck?',
    ]) {
      expect([text, isStatusQuestion(text)]).toEqual([text, true]);
    }
    for (const text of [
      'Also add a dark mode',
      'make the matches page pink',
      'why is it taking so long? also change the font',
      'Can you add a chat feature',
    ]) {
      expect([text, isStatusQuestion(text)]).toEqual([text, false]);
    }
  });

  it('knows "nothing is showing" after a build that saved nothing', () => {
    expect(isNothingShowing('Nothing is showing')).toBe(true);
    expect(isNothingShowing("it's blank")).toBe(true);
    expect(isNothingShowing('where is my app?')).toBe(true);
    expect(isNothingShowing('add a profile page')).toBe(false);
  });

  it('answers from the run state: phase, time and what is left, no tool names', () => {
    const now = Date.parse('2026-11-09T15:54:00Z');
    const answer = statusAnswer({
      status: {
        phase: 'fix',
        kind: 'app',
        firstBuild: true,
        attempt: 2,
        maxAttempts: 5,
        problems: 3,
        startedAt: '2026-11-09T15:50:00Z',
      },
      startedAt: '2026-11-09T15:50:00Z',
      now,
      left: ['Matching'],
    });
    expect(answer).toContain('4 min so far');
    expect(answer).toContain('3 problems');
    expect(answer).toContain('try 2 of 5');
    expect(answer).toContain('Still to do: Matching.');
    expect(answer).not.toMatch(/write_files|—/);
    expect(statusAnswer({ status: null, startedAt: new Date(now), now, left: [] })).toContain(
      'under a minute',
    );
  });

  it('says plainly when the first build did not save, with the way on', () => {
    const text = unsavedFirstBuildText('app', ['Chat between matches']);
    expect(text).toContain("didn't save");
    expect(text).toContain("Here's what's left: Chat between matches.");
    expect(text).toContain('Continue');
    expect(resumesFirstBuild('Continue', null)).toBe(true);
    expect(resumesFirstBuild('anything', CONTINUE_FIRST_BUILD_ID)).toBe(true);
    expect(resumesFirstBuild('continue with a blue theme instead', null)).toBe(false);
  });
});

describe('heldScreensText (J2)', () => {
  it('names the held screens in plain words and offers Continue', () => {
    const notSaved =
      'src/pages/Home.tsx was not saved (kept as a draft): line 98: Dynamic import() is not allowed. Fix it with edit_files.';
    expect(heldScreensText('app', notSaved)).toBe(
      "Most of your app saved, but the Home screen didn't pass its checks, so the preview shows the old version there. I kept the draft. Press Continue and I'll finish it.",
    );
  });
});
