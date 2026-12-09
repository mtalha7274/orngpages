import { z } from 'zod';
import type { Vibe } from '../intake/enums';
import { AA_TEXT_CONTRAST, contrastRatio, nearestAccessibleColor } from '../utils/contrast';

export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'Use a 6-digit hex color like #1d4ed8')
  .transform((color) => color.toLowerCase());

/** Curated Google Fonts (families, weights and fallbacks live in @repo/site-components). */
export const FONT_IDS = [
  'inter',
  'dm-sans',
  'poppins',
  'montserrat',
  'outfit',
  'work-sans',
  'nunito',
  'raleway',
  'source-sans-3',
  'space-grotesk',
  'josefin-sans',
  'playfair-display',
  'lora',
  'merriweather',
  'fraunces',
  'libre-baskerville',
  // BUILDER-QUALITY-PLAN BQ1.4: modern sans, rounded and display faces models reach for (Baloo was @imported by hand).
  'plus-jakarta-sans',
  'manrope',
  'sora',
  'bricolage-grotesque',
  'figtree',
  'onest',
  'geist',
  'lexend',
  'archivo',
  'syne',
  'unbounded',
  'red-hat-display',
  'urbanist',
  'rubik',
  'karla',
  'ibm-plex-sans',
  'baloo-2',
  'quicksand',
  'fredoka',
  'instrument-serif',
  'dm-serif-display',
  'cormorant-garamond',
  'eb-garamond',
  'crimson-pro',
  'newsreader',
  'bodoni-moda',
  'jetbrains-mono',
] as const;
export const FontIdSchema = z.enum(FONT_IDS);
export type FontId = z.infer<typeof FontIdSchema>;

/** Kept so the sites that use them still render, but never picked for a new look: Fraunces (its italic "f" drops below
 * the line; the owner asked for it out of the library, 2026-10-23). AI saves can't newly choose one. */
export const RETIRED_FONTS: ReadonlySet<FontId> = new Set<FontId>(['fraunces']);

/** The retired fonts a theme file uses (heading and body), in order. An unreadable file uses none. */
export function retiredFontsIn(themeJson: string | undefined): FontId[] {
  try {
    const fonts =
      (JSON.parse(themeJson ?? '{}') as { fonts?: Record<string, unknown> }).fonts ?? {};
    return Object.values(fonts).filter(
      (font): font is FontId => typeof font === 'string' && RETIRED_FONTS.has(font as FontId),
    );
  } catch {
    return [];
  }
}

/**
 * CLONE-IMPORT-PLAN CN5.2: a Google Fonts family outside `FONT_IDS`, set by a clone or an import when the source used
 * it and Google serves it (checked server-side, with the weights it has). It wins over the slot's `FontId`, which
 * stays as the closest font we list (the fallback in the stack, and what the rest of the app reads). Loaded like the
 * listed fonts, from Google Fonts (sites' CSP already allows fonts.googleapis.com and fonts.gstatic.com).
 */
export const GoogleFontSchema = z.object({
  /** The family as Google names it (`Roboto Slab`): letters, digits and single spaces, so it's safe in a URL and CSS. */
  family: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/, 'A Google Fonts family name')
    .max(60),
  /** The weights Google serves for it (checked), so the stylesheet request can't fail on a missing one. */
  weights: z.array(z.number().int().min(100).max(900).multipleOf(100)).min(1).max(9),
});
export type GoogleFont = z.infer<typeof GoogleFontSchema>;

export const GOOGLE_FONT_SLOTS = ['heading', 'body', 'accent'] as const;
export type GoogleFontSlot = (typeof GOOGLE_FONT_SLOTS)[number];

export const GoogleFontsSchema = z.object({
  heading: GoogleFontSchema.optional(),
  body: GoogleFontSchema.optional(),
  /** A third face for prominent text (a script subtitle): the `font-accent` class. Without it, that class is the
   * heading font. */
  accent: GoogleFontSchema.optional(),
});
export type GoogleFonts = z.infer<typeof GoogleFontsSchema>;

/** CN5.2: the Google families a theme file sets, by slot. An unreadable file sets none. */
export function googleFamiliesIn(
  themeJson: string | undefined,
): Partial<Record<GoogleFontSlot, string>> {
  try {
    const parsed = GoogleFontsSchema.safeParse(
      (JSON.parse(themeJson ?? '{}') as { googleFonts?: unknown }).googleFonts ?? {},
    );
    if (!parsed.success) return {};
    const families: Partial<Record<GoogleFontSlot, string>> = {};
    for (const slot of GOOGLE_FONT_SLOTS) {
      const family = parsed.data[slot]?.family;
      if (family) families[slot] = family;
    }
    return families;
  } catch {
    return {};
  }
}

export const THEME_RADII = ['none', 'sm', 'md', 'lg', 'full'] as const;
export const BUTTON_STYLES = ['solid', 'outline', 'pill'] as const;
export const DENSITIES = ['compact', 'comfortable', 'airy'] as const;

export const ThemeColorsSchema = z.object({
  primary: HexColorSchema,
  primaryForeground: HexColorSchema,
  secondary: HexColorSchema,
  accent: HexColorSchema,
  background: HexColorSchema,
  surface: HexColorSchema,
  foreground: HexColorSchema,
  muted: HexColorSchema,
  border: HexColorSchema,
});
export type ThemeColors = z.infer<typeof ThemeColorsSchema>;

export const ThemeSchema = z.object({
  preset: z.string().max(40).optional(),
  colors: ThemeColorsSchema,
  fonts: z.object({ heading: FontIdSchema, body: FontIdSchema }),
  /** CN5.2: Google families that win over `fonts` when set (clone and import only). */
  googleFonts: GoogleFontsSchema.optional(),
  radius: z.enum(THEME_RADII),
  buttonStyle: z.enum(BUTTON_STYLES),
  density: z.enum(DENSITIES),
});
export type Theme = z.infer<typeof ThemeSchema>;

type ColorRole = keyof ThemeColors;

/** Color pairs that carry text and must meet WCAG AA (BACKEND-PLAN §5.2). Links use primary on background. */
export const THEME_CONTRAST_PAIRS: ReadonlyArray<
  readonly [foreground: ColorRole, background: ColorRole]
> = [
  ['foreground', 'background'],
  ['foreground', 'surface'],
  ['muted', 'background'],
  ['muted', 'surface'],
  ['primary', 'background'],
  ['primaryForeground', 'primary'],
];

export interface ContrastIssue {
  foreground: ColorRole;
  background: ColorRole;
  ratio: number;
  /** Nearest passing replacement for the foreground color. */
  suggestion: string;
}

export function themeContrastIssues(colors: ThemeColors): ContrastIssue[] {
  return THEME_CONTRAST_PAIRS.flatMap(([foreground, background]) => {
    const ratio = contrastRatio(colors[foreground], colors[background]);
    return ratio >= AA_TEXT_CONTRAST
      ? []
      : [
          {
            foreground,
            background,
            ratio,
            suggestion: nearestAccessibleColor(colors[foreground], colors[background]),
          },
        ];
  });
}

/** Replaces each failing text color with its nearest accessible shade until every pair passes. Fixing one pair
 * can break another (a darker `primary` may now clash with `primaryForeground`), hence the few passes. */
export function withAccessibleContrast(colors: ThemeColors): {
  colors: ThemeColors;
  adjusted: ColorRole[];
} {
  let next = { ...colors };
  const adjusted = new Set<ColorRole>();
  for (let pass = 0; pass < 8; pass += 1) {
    const issue = themeContrastIssues(next)[0];
    if (!issue) {
      break;
    }
    next[issue.foreground] = issue.suggestion;
    adjusted.add(issue.foreground);
  }
  return { colors: next, adjusted: [...adjusted] };
}

export interface FontPairing {
  heading: FontId;
  body: FontId;
  vibes: readonly Vibe[];
}

export const FONT_PAIRINGS: readonly FontPairing[] = [
  { heading: 'outfit', body: 'inter', vibes: ['friendly', 'minimal'] },
  { heading: 'playfair-display', body: 'dm-sans', vibes: ['premium'] },
  { heading: 'montserrat', body: 'work-sans', vibes: ['bold', 'trustworthy'] },
  { heading: 'dm-sans', body: 'source-sans-3', vibes: ['trustworthy', 'minimal'] },
  { heading: 'bricolage-grotesque', body: 'nunito', vibes: ['friendly', 'playful'] },
  { heading: 'libre-baskerville', body: 'inter', vibes: ['premium', 'trustworthy'] },
  { heading: 'josefin-sans', body: 'nunito', vibes: ['playful', 'friendly'] },
  { heading: 'space-grotesk', body: 'inter', vibes: ['minimal', 'bold'] },
  { heading: 'poppins', body: 'dm-sans', vibes: ['playful', 'bold'] },
  { heading: 'raleway', body: 'source-sans-3', vibes: ['minimal', 'premium'] },
  { heading: 'merriweather', body: 'work-sans', vibes: ['trustworthy', 'friendly'] },
  { heading: 'lora', body: 'raleway', vibes: ['premium', 'friendly'] },
];
