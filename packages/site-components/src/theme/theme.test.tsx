// @vitest-environment node
import { themeContrastIssues } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildSiteCss, generatedCssModule } from '../../scripts/build-assets.mjs';
import { SITE_CSS } from '../styles/site-css.generated';
import { themeToCss, themeToCssVars } from './css-vars';
import { googleFontsUrl } from './fonts';
import { ThemeStyle } from './ThemeStyle';

const freshWater = THEME_PRESETS.find((preset) => preset.id === 'fresh-water')!.theme;

describe('themeToCssVars', () => {
  it('maps colors, fonts, radius, density and button style', () => {
    const vars = themeToCssVars(freshWater);
    expect(vars).toMatchObject({
      '--c-primary': '#0369a1',
      '--c-primary-fg': '#ffffff',
      '--c-bg': '#ffffff',
      '--font-heading': expect.stringMatching(/^"Outfit", ui-sans-serif/),
      '--radius': '0.875rem',
      '--btn-bg': 'var(--c-primary)',
    });
    expect(vars['--space-section']).toContain('clamp(');
  });

  it('uses pill radius and outline colors from the button style', () => {
    expect(themeToCssVars({ ...freshWater, buttonStyle: 'pill' })['--btn-radius']).toBe('9999px');
    expect(themeToCssVars({ ...freshWater, buttonStyle: 'outline' })).toMatchObject({
      '--btn-bg': 'transparent',
      '--btn-fg': 'var(--c-primary)',
    });
  });

  it('refuses anything that is not a hex color, so the inline style cannot be escaped', () => {
    const hostile = {
      ...freshWater,
      colors: { ...freshWater.colors, primary: 'red;}body{display:none' },
    };
    expect(() => themeToCss(hostile)).toThrow('6-digit hex');
  });
});

describe('ThemeStyle', () => {
  it('renders the variables with unescaped font quotes', () => {
    const html = renderToStaticMarkup(<ThemeStyle theme={freshWater} />);
    expect(html).toContain(':root{--c-primary:#0369a1;');
    expect(html).toContain('"Outfit"');
    expect(html).not.toContain('&quot;');
  });
});

describe('googleFontsUrl', () => {
  it('requests heading and body families with only the weights in use', () => {
    expect(googleFontsUrl(freshWater)).toBe(
      'https://fonts.googleapis.com/css2?family=Outfit:wght@600;700&family=Inter:wght@400;600&display=swap',
    );
  });

  it('merges weights when heading and body share a family, and skips unavailable weights', () => {
    expect(googleFontsUrl({ fonts: { heading: 'inter', body: 'inter' } })).toBe(
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap',
    );
    expect(googleFontsUrl({ fonts: { heading: 'libre-baskerville', body: 'inter' } })).toContain(
      'family=Libre+Baskerville:wght@700&',
    );
  });
});

describe('Google families outside the list (CN5.2)', () => {
  const cloned = {
    ...freshWater,
    fonts: { heading: 'montserrat', body: 'merriweather' } as const,
    googleFonts: {
      body: { family: 'Roboto Slab', weights: [400, 500, 600, 700] },
      accent: { family: 'Kaushan Script', weights: [400] },
    },
  };

  it('loads the Google family in place of the listed one, with its weights', () => {
    expect(googleFontsUrl(cloned)).toBe(
      'https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700&family=Roboto+Slab:wght@400;500;600;700&family=Kaushan+Script:wght@400&display=swap',
    );
  });

  it('puts the Google family first in the stack, the listed font behind it', () => {
    const vars = themeToCssVars(cloned);
    expect(vars['--font-body']).toMatch(/^"Roboto Slab", "Merriweather", ui-serif/);
    expect(vars['--font-heading']).toMatch(/^"Montserrat", /);
    expect(vars['--font-accent']).toMatch(/^"Kaushan Script", "Montserrat", /);
    const plain = themeToCssVars(freshWater);
    expect(plain['--font-accent']).toBe(plain['--font-heading']);
  });

  it('loads every weight of a Google family, even one without a 400', () => {
    expect(
      googleFontsUrl({
        fonts: { heading: 'inter', body: 'inter' },
        googleFonts: { heading: { family: 'Big Shoulders Stencil', weights: [800, 900] } },
      }),
    ).toContain('family=Big+Shoulders+Stencil:wght@800;900&');
  });
});

describe('theme presets', () => {
  it.each(THEME_PRESETS.map((preset) => [preset.id, preset.theme] as const))(
    '%s meets AA contrast',
    (_id, theme) => {
      expect(themeContrastIssues(theme.colors)).toEqual([]);
    },
  );
});

describe('site.css bundle', () => {
  it('is up to date (run `pnpm build:assets` if this fails)', () => {
    expect(generatedCssModule(SITE_CSS)).toBe(generatedCssModule(buildSiteCss()));
  });
});
