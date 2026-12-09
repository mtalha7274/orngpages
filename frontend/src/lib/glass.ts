/**
 * Frosted glass: the one surface for everything that floats over the app. The Share popover set the look, and the
 * shared primitives (popover, dropdown menu and its side menus, dialog, sheet, drawer) carry it, as do the preview
 * toolbar and the text selection bar. A dim tint of the theme (`--glass` in src/styles/globals.css) with the page
 * blurred and a little more saturated behind it, a hairline edge and a highlight along the top over a soft, wide
 * shadow (`shadow-glass`). Plain Tailwind classes, so `cn` lets them replace a component's own background, ring and
 * shadow. Change the look here and in those two tokens, never per popup.
 */
export const GLASS =
  'bg-glass ring-1 ring-foreground/10 shadow-glass backdrop-blur-2xl backdrop-saturate-[1.8]';
