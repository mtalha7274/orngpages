import type { Theme } from '@repo/shared';
import { themeToCss } from './css-vars';

/**
 * Emits the theme's CSS variables. React would HTML-escape the quotes in font names inside <style>, so the CSS is
 * set as raw HTML: it is built only from validated hex colors and registry font names, never from owner text.
 * The preview swaps this tag on theme changes without remounting sections.
 */
export function ThemeStyle({ theme }: { theme: Theme }) {
  // oxlint-disable-next-line react/no-danger
  return <style data-theme-style="" dangerouslySetInnerHTML={{ __html: themeToCss(theme) }} />;
}
