import { describe, expect, it } from 'vitest';
import { ThemePatchSchema } from '../page-editor';
import { googleFamiliesIn, ThemeSchema } from './index';
import { THEME_PRESETS } from './presets';

const base = THEME_PRESETS[0]!.theme;

describe('googleFonts on the theme (CN5.2)', () => {
  it('accepts a Google family with its weights next to the listed fonts', () => {
    const theme = ThemeSchema.parse({
      ...base,
      fonts: { heading: 'montserrat', body: 'merriweather' },
      googleFonts: {
        body: { family: 'Roboto Slab', weights: [400, 700] },
        accent: { family: 'Kaushan Script', weights: [400] },
      },
    });
    expect(theme.googleFonts?.body?.family).toBe('Roboto Slab');
    expect(googleFamiliesIn(JSON.stringify(theme))).toEqual({
      body: 'Roboto Slab',
      accent: 'Kaushan Script',
    });
  });

  it('refuses a name that could break out of a URL or CSS, and odd weights', () => {
    for (const family of ['Roboto";}body{x', 'a&family=b', '../x', '']) {
      expect(
        ThemeSchema.safeParse({ ...base, googleFonts: { body: { family, weights: [400] } } })
          .success,
      ).toBe(false);
    }
    expect(
      ThemeSchema.safeParse({
        ...base,
        googleFonts: { body: { family: 'Roboto Slab', weights: [450] } },
      }).success,
    ).toBe(false);
  });

  it('keeps themes without it valid, and the agent patch has no googleFonts', () => {
    expect(ThemeSchema.parse(base).googleFonts).toBeUndefined();
    expect('googleFonts' in ThemePatchSchema.shape).toBe(false);
    expect(googleFamiliesIn('not json')).toEqual({});
  });
});
