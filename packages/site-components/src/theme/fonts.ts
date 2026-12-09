import type { FontId, GoogleFont, Theme } from '@repo/shared';

const SANS_FALLBACK =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const SERIF_FALLBACK = 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif';
const MONO_FALLBACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export interface FontDefinition {
  family: string;
  /** Weights Google Fonts serves for this family. */
  weights: readonly number[];
  fallback: string;
}

const ALL_WEIGHTS = [400, 500, 600, 700, 800] as const;

export const FONT_REGISTRY: Readonly<Record<FontId, FontDefinition>> = {
  inter: { family: 'Inter', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'dm-sans': { family: 'DM Sans', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  poppins: { family: 'Poppins', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  montserrat: { family: 'Montserrat', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  outfit: { family: 'Outfit', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'work-sans': { family: 'Work Sans', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  nunito: { family: 'Nunito', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  raleway: { family: 'Raleway', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'source-sans-3': { family: 'Source Sans 3', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'space-grotesk': {
    family: 'Space Grotesk',
    weights: [400, 500, 600, 700],
    fallback: SANS_FALLBACK,
  },
  'josefin-sans': {
    family: 'Josefin Sans',
    weights: [400, 500, 600, 700],
    fallback: SANS_FALLBACK,
  },
  'playfair-display': {
    family: 'Playfair Display',
    weights: ALL_WEIGHTS,
    fallback: SERIF_FALLBACK,
  },
  lora: { family: 'Lora', weights: [400, 500, 600, 700], fallback: SERIF_FALLBACK },
  merriweather: { family: 'Merriweather', weights: ALL_WEIGHTS, fallback: SERIF_FALLBACK },
  fraunces: { family: 'Fraunces', weights: ALL_WEIGHTS, fallback: SERIF_FALLBACK },
  'libre-baskerville': {
    family: 'Libre Baskerville',
    weights: [400, 700],
    fallback: SERIF_FALLBACK,
  },
  // BQ1.4. Weights are what Google Fonts serves: a weight it doesn't have fails the whole stylesheet request.
  'plus-jakarta-sans': {
    family: 'Plus Jakarta Sans',
    weights: ALL_WEIGHTS,
    fallback: SANS_FALLBACK,
  },
  manrope: { family: 'Manrope', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  sora: { family: 'Sora', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'bricolage-grotesque': {
    family: 'Bricolage Grotesque',
    weights: ALL_WEIGHTS,
    fallback: SANS_FALLBACK,
  },
  figtree: { family: 'Figtree', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  onest: { family: 'Onest', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  geist: { family: 'Geist', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  lexend: { family: 'Lexend', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  archivo: { family: 'Archivo', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  syne: { family: 'Syne', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  unbounded: { family: 'Unbounded', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'red-hat-display': { family: 'Red Hat Display', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  urbanist: { family: 'Urbanist', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  rubik: { family: 'Rubik', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  karla: { family: 'Karla', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  'ibm-plex-sans': {
    family: 'IBM Plex Sans',
    weights: [400, 500, 600, 700],
    fallback: SANS_FALLBACK,
  },
  'baloo-2': { family: 'Baloo 2', weights: ALL_WEIGHTS, fallback: SANS_FALLBACK },
  quicksand: { family: 'Quicksand', weights: [400, 500, 600, 700], fallback: SANS_FALLBACK },
  fredoka: { family: 'Fredoka', weights: [400, 500, 600, 700], fallback: SANS_FALLBACK },
  // One weight: headings set in it should be `font-normal` (a bold weight would be faked).
  'instrument-serif': { family: 'Instrument Serif', weights: [400], fallback: SERIF_FALLBACK },
  'dm-serif-display': { family: 'DM Serif Display', weights: [400], fallback: SERIF_FALLBACK },
  'cormorant-garamond': {
    family: 'Cormorant Garamond',
    weights: [400, 500, 600, 700],
    fallback: SERIF_FALLBACK,
  },
  'eb-garamond': { family: 'EB Garamond', weights: ALL_WEIGHTS, fallback: SERIF_FALLBACK },
  'crimson-pro': { family: 'Crimson Pro', weights: ALL_WEIGHTS, fallback: SERIF_FALLBACK },
  newsreader: { family: 'Newsreader', weights: ALL_WEIGHTS, fallback: SERIF_FALLBACK },
  'bodoni-moda': { family: 'Bodoni Moda', weights: ALL_WEIGHTS, fallback: SERIF_FALLBACK },
  'jetbrains-mono': { family: 'JetBrains Mono', weights: ALL_WEIGHTS, fallback: MONO_FALLBACK },
};

const HEADING_WEIGHTS = [600, 700];
const BODY_WEIGHTS = [400, 600];

export function fontStack(fontId: FontId): string {
  const { family, fallback } = FONT_REGISTRY[fontId];
  return `"${family}", ${fallback}`;
}

/** CN5.2: a Google family the schema already checked (letters, digits, spaces), quoted, with a font we list behind it. */
export function googleFontStack(font: GoogleFont, fallback: FontId): string {
  return `"${font.family.replace(/[^A-Za-z0-9 ]/g, '')}", ${fontStack(fallback)}`;
}

/** The stack for the theme's heading or body: its Google family when one is set (CN5.2), else the listed font. */
export function themeFontStack(
  theme: Pick<Theme, 'fonts' | 'googleFonts'>,
  slot: 'heading' | 'body',
): string {
  const google = theme.googleFonts?.[slot];
  return google ? googleFontStack(google, theme.fonts[slot]) : fontStack(theme.fonts[slot]);
}

/** CN5.2: the `font-accent` class: the accent's Google family, else the heading font. */
export function accentFontStack(theme: Pick<Theme, 'fonts' | 'googleFonts'>): string {
  const accent = theme.googleFonts?.accent;
  return accent ? googleFontStack(accent, theme.fonts.heading) : themeFontStack(theme, 'heading');
}

/** Google Fonts CSS2 URL loading only the families and weights the theme uses. */
export function googleFontsUrl({
  fonts,
  googleFonts,
}: Pick<Theme, 'fonts'> & Partial<Pick<Theme, 'googleFonts'>>): string {
  const requested = new Map<string, Set<number>>();
  const request = (family: string, available: readonly number[], weights: number[]) => {
    const set = requested.get(family) ?? new Set<number>();
    for (const weight of weights) {
      if (available.includes(weight)) {
        set.add(weight);
      }
    }
    // None of the wanted weights: the bare family loads its 400 (a script with only 400). A Google family without a
    // 400 (CN5.2) asks for its nearest weight instead, or the whole request would fail.
    if (set.size === 0 && available.length > 0 && !available.includes(400)) {
      const target = weights[0] ?? 400;
      set.add([...available].toSorted((a, b) => Math.abs(a - target) - Math.abs(b - target))[0]!);
    }
    requested.set(family, set);
  };
  const slot = (key: 'heading' | 'body', weights: number[]) => {
    const google = googleFonts?.[key];
    if (google) {
      // CN5.2: a clone's own font, in every weight it has: the site's CSS may use any (Lovable headings are 800), and a
      // browser downloads only the weights a page shows.
      request(google.family, google.weights, [...google.weights]);
    } else {
      const font = FONT_REGISTRY[fonts[key]];
      request(font.family, font.weights, weights);
    }
  };
  slot('heading', HEADING_WEIGHTS);
  slot('body', BODY_WEIGHTS);
  if (googleFonts?.accent) {
    request(googleFonts.accent.family, googleFonts.accent.weights, [...googleFonts.accent.weights]);
  }

  const families = [...requested].map(([name, weights]) => {
    const family = name.replaceAll(' ', '+');
    const sorted = [...weights].toSorted((a, b) => a - b);
    return sorted.length > 0 ? `family=${family}:wght@${sorted.join(';')}` : `family=${family}`;
  });
  return `https://fonts.googleapis.com/css2?${families.join('&')}&display=swap`;
}
