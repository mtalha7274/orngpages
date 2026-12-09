import { describe, expect, it } from 'vitest';
import { extractPalette } from './palette';

function pixels(...runs: Array<[count: number, rgba: [number, number, number, number]]>): number[] {
  return runs.flatMap(([count, rgba]) => Array.from({ length: count }, () => rgba).flat());
}

describe('extractPalette', () => {
  it('returns the most common colors, ignoring white background and transparency', () => {
    const data = pixels(
      [40, [255, 255, 255, 255]],
      [20, [3, 105, 161, 255]],
      [10, [245, 158, 11, 255]],
      [30, [0, 200, 0, 0]],
    );
    expect(extractPalette(data)).toEqual(['#0369a1', '#f59e0b']);
  });

  it('skips shades too close to a color already picked', () => {
    // 44 red (not 10) lands in a different quantization bucket, so this exercises the
    // distinct-color filter itself rather than being merged during bucketing.
    const data = pixels(
      [25, [3, 105, 161, 255]],
      [15, [44, 105, 161, 255]],
      [5, [20, 20, 20, 255]],
    );
    expect(extractPalette(data, 2)).toEqual(['#0369a1', '#141414']);
  });
});
