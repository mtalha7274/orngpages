import { describe, expect, it } from 'vitest';
import { contrastRatio, hexToRgb, meetsAA, nearestAccessibleColor, rgbToHex } from './contrast';

describe('contrast utilities', () => {
  it('converts between hex and rgb', () => {
    expect(hexToRgb('#1d4ed8')).toEqual([29, 78, 216]);
    expect(rgbToHex([29, 78, 216])).toBe('#1d4ed8');
    expect(() => hexToRgb('blue')).toThrow('Invalid hex color');
  });

  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    expect(contrastRatio('#ffffff', '#000000')).toBe(contrastRatio('#000000', '#ffffff'));
  });

  it('checks the 4.5:1 AA threshold', () => {
    expect(meetsAA('#767676', '#ffffff')).toBe(true);
    expect(meetsAA('#777777', '#ffffff')).toBe(false);
  });

  it('suggests the nearest color that passes AA', () => {
    const suggestion = nearestAccessibleColor('#9ca3af', '#ffffff');
    expect(meetsAA(suggestion, '#ffffff')).toBe(true);
    expect(suggestion).not.toBe('#9ca3af');
    expect(nearestAccessibleColor('#1d4ed8', '#ffffff')).toBe('#1d4ed8');
    expect(meetsAA(nearestAccessibleColor('#1e293b', '#0f172a'), '#0f172a')).toBe(true);
  });
});
