import { describe, expect, it } from 'vitest';
import { earlierToolInput, earlierToolOutput } from './earlier-turns';

describe('earlier turns (CLEAN-APPS-PLAN CL4.3)', () => {
  it("cuts whole files and long lists in an earlier call's input and keeps the short fields", () => {
    const slim = earlierToolInput({
      files: Array.from({ length: 8 }, (_, i) => ({
        path: `src/pages/P${i}.tsx`,
        content: 'x'.repeat(5_000),
      })),
      reason: 'first build',
    }) as { files: unknown[]; reason: string };
    expect(slim.reason).toBe('first build');
    expect(slim.files).toHaveLength(4);
    expect(slim.files[3]).toBe('(5 more)');
    expect(JSON.stringify(slim).length).toBeLessThan(1_000);
  });

  it('keeps what a result said, not its details', () => {
    expect(
      earlierToolOutput({
        ok: true,
        passed: '0 of 2 journeys passed.',
        journeys: [{ name: 'Mutual likes', steps: [] }],
        error: { code: 'X', message: 'Nope', hint: 'long' },
      }),
    ).toEqual({
      ok: true,
      passed: '0 of 2 journeys passed.',
      journeys: '(1 items)',
      error: { code: 'X', message: 'Nope' },
    });
  });
});
