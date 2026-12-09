import { describe, expect, it } from 'vitest';
import { HandoffNoteSchema, handoffNoteMarkdown, looksLikeSecret, workingState } from './log';

describe('the shared log (MCP-FIRST-PLAN MF4)', () => {
  it.each([
    'sk-proj-abcdefghijklmnopqrstuvwx',
    'sk_live_51HxAbCdEfGhIjKlMnOp', // gitleaks:allow (a made-up test value)
    'rk_live_abcdefghijklmnopqrst', // gitleaks:allow (a made-up test value)
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'AKIAABCDEFGHIJKLMNOP', // gitleaks:allow (a made-up test value)
    'AIzaSyA1234567890abcdefghijklmnopqrstu',
    'xoxb-1234567890-abcdefghij',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', // gitleaks:allow (a made-up test value)
    'key: Zq8vK2mP9xL4nB7wR1tY6uH3jF5dS0aG', // gitleaks:allow (a made-up test value)
    '-----BEGIN RSA PRIVATE KEY-----',
  ])('refuses %s', (text) => expect(looksLikeSecret(`Here it is: ${text}`)).toBe(true));

  it.each([
    'Built the home page and a contact form. Changed 6 files.',
    'https://images.pexels.com/photos/1234567/pexels-photo-1234567.jpeg?auto=compress&cs=tinysrgb',
    'Undo 019a1b2c-3d4e-7f80-9123-456789abcdef if you want it back.',
    'src/sections/HeroWithBackgroundImageAndCallToAction.tsx',
    'Colour #1a2b3c, font Inter, radius 12px.',
  ])('lets plain text through: %s', (text) => expect(looksLikeSecret(text)).toBe(false));

  it('writes the note in parts, leaving empty ones out', () => {
    const note = HandoffNoteSchema.parse({ goal: 'A site for Pool Pros', done: 'Home, Contact' });
    expect(handoffNoteMarkdown(note)).toBe(
      '**Goal**\nA site for Pool Pros\n\n**Done**\nHome, Contact',
    );
  });

  it('keeps each part within its limit', () => {
    expect(HandoffNoteSchema.safeParse({ goal: 'x', done: 'y'.repeat(4_001) }).success).toBe(false);
  });
});

/** 10:mm on a fixed day. */
const t = (minute: number) => new Date(Date.UTC(2026, 11, 6, 10, minute)).toISOString();

describe('whether an app is still at work (MCP-FIRST-PLAN MF4.9)', () => {
  const status = (lastMinute: number, untilMinute: number) => ({
    clientName: 'Codex',
    since: t(0),
    lastAt: t(lastMinute),
    doing: 'Checking the site',
    until: t(untilMinute),
  });
  const at = (minute: number) => Date.parse(t(minute));

  it('works while calls come, goes quiet when they stop, and is done after half an hour', () => {
    expect(workingState(status(10, 15), at(12))).toBe('working');
    expect(workingState(status(10, 15), at(20))).toBe('quiet');
    expect(workingState(status(10, 15), at(41))).toBe('done');
    expect(workingState(null, at(0))).toBe('done');
  });

  it('is done a minute after a call that follows its reply, not "last active" (MF4.15)', () => {
    expect(workingState(status(10, 11), at(10))).toBe('working');
    expect(workingState(status(10, 11), at(12))).toBe('done');
  });
});
