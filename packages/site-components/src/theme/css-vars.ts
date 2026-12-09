import type { Theme } from '@repo/shared';
import { accentFontStack, themeFontStack } from './fonts';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const RADII: Record<Theme['radius'], { control: string; card: string }> = {
  none: { control: '0px', card: '0px' },
  sm: { control: '0.25rem', card: '0.375rem' },
  md: { control: '0.5rem', card: '0.75rem' },
  lg: { control: '0.875rem', card: '1.25rem' },
  full: { control: '9999px', card: '1.75rem' },
};

const DENSITY: Record<Theme['density'], { section: string; stack: string; gap: string }> = {
  compact: { section: 'clamp(2.5rem, 2rem + 2.5vw, 3.75rem)', stack: '0.75rem', gap: '1rem' },
  comfortable: { section: 'clamp(3.5rem, 2.5rem + 5vw, 6rem)', stack: '1rem', gap: '1.5rem' },
  airy: { section: 'clamp(4.5rem, 3rem + 7vw, 8rem)', stack: '1.25rem', gap: '2rem' },
};

const SOLID_BUTTON = {
  '--btn-bg': 'var(--c-primary)',
  '--btn-fg': 'var(--c-primary-fg)',
  '--btn-border': 'var(--c-primary)',
  '--btn-bg-hover': 'var(--c-primary)',
  '--btn-fg-hover': 'var(--c-primary-fg)',
};

const BUTTONS: Record<Theme['buttonStyle'], Record<string, string>> = {
  solid: { ...SOLID_BUTTON, '--btn-radius': 'var(--radius)' },
  pill: { ...SOLID_BUTTON, '--btn-radius': '9999px' },
  outline: {
    '--btn-bg': 'transparent',
    '--btn-fg': 'var(--c-primary)',
    '--btn-border': 'var(--c-primary)',
    '--btn-bg-hover': 'var(--c-primary)',
    '--btn-fg-hover': 'var(--c-primary-fg)',
    '--btn-radius': 'var(--radius)',
  },
};

/** CSS custom properties for a theme. Colors are re-checked here because the result is inlined into a <style>. */
export function themeToCssVars(theme: Theme): Record<string, string> {
  const { colors } = theme;
  for (const [role, value] of Object.entries(colors)) {
    if (!HEX_COLOR.test(value)) {
      throw new Error(`Theme color "${role}" must be a 6-digit hex color`);
    }
  }
  const radius = RADII[theme.radius];
  const density = DENSITY[theme.density];

  return {
    '--c-primary': colors.primary,
    '--c-primary-fg': colors.primaryForeground,
    '--c-secondary': colors.secondary,
    '--c-accent': colors.accent,
    '--c-bg': colors.background,
    '--c-surface': colors.surface,
    '--c-fg': colors.foreground,
    '--c-muted': colors.muted,
    '--c-border': colors.border,
    '--font-heading': themeFontStack(theme, 'heading'),
    '--font-body': themeFontStack(theme, 'body'),
    // CN5.2: the `font-accent` class (a clone's script subtitles); the heading font when the theme has no accent.
    '--font-accent': accentFontStack(theme),
    '--radius': radius.control,
    '--radius-card': radius.card,
    '--space-section': density.section,
    '--space-stack': density.stack,
    '--space-gap': density.gap,
    ...BUTTONS[theme.buttonStyle],
  };
}

export function themeToCss(theme: Theme): string {
  const declarations = Object.entries(themeToCssVars(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
  return `:root{${declarations}}`;
}
