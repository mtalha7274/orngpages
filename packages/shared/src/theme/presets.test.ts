import { describe, expect, it } from 'vitest';
import { FONT_PAIRINGS, ThemeSchema, themeContrastIssues } from './index';
import { THEME_PRESETS } from './presets';

describe('THEME_PRESETS', () => {
  it('has at least 10 presets with unique ids', () => {
    expect(THEME_PRESETS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(THEME_PRESETS.map((preset) => preset.id)).size).toBe(THEME_PRESETS.length);
  });

  it.each(THEME_PRESETS.map((preset) => [preset.id, preset] as const))(
    '%s is a valid, accessible theme',
    (id, preset) => {
      expect(ThemeSchema.parse(preset.theme)).toEqual(preset.theme);
      expect(preset.theme.preset).toBe(id);
      expect(themeContrastIssues(preset.theme.colors)).toEqual([]);
    },
  );
});

describe('themeContrastIssues', () => {
  it('reports failing pairs with a passing suggestion', () => {
    const colors = { ...THEME_PRESETS[0]!.theme.colors, muted: '#cbd5e1' };
    const issues = themeContrastIssues(colors);
    expect(issues.map((issue) => `${issue.foreground}/${issue.background}`)).toEqual([
      'muted/background',
      'muted/surface',
    ]);
    expect(themeContrastIssues({ ...colors, muted: issues[1]!.suggestion })).toEqual([]);
  });
});

describe('FONT_PAIRINGS', () => {
  it('pairs different fonts for heading and body', () => {
    for (const pairing of FONT_PAIRINGS) {
      expect(pairing.heading).not.toBe(pairing.body);
    }
  });
});
