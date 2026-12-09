/**
 * MARKETING-SEO-PLAN MS2.6: a public page first paints its prerendered HTML (`#prerendered`, built by
 * the hosted edition's prerender), before any script loads. The app renders hidden behind it (`#prerendered + #root` in index.html)
 * and takes over in one frame once its first screen is ready (`PrerenderHandoff`). These helpers keep that swap
 * invisible: nothing typed is lost, the scroll stays put and entrances that already played don't replay.
 */
const PRERENDERED_ID = 'prerendered';

/** Set on <html> from the handoff until the first navigation: the page on screen has already made its entrance. */
export const HANDOFF_CLASS = 'handoff';

function prerendered(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(PRERENDERED_ID);
}

/** True while the app's first screen is being built behind the prerendered page (read it while rendering). */
export function isHandingOff(): boolean {
  return prerendered() !== null;
}

/** What the visitor already typed into the prerendered page's field with this id, to carry into the app's own. */
export function prerenderedValue(id: string): string {
  const field = prerendered()?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[id="${id}"]`,
  );
  return field?.value ?? '';
}

/**
 * Removes the prerendered page, which shows the app underneath, and keeps the visitor where they were: the same
 * scroll position and, if they were in a field, the same field. `scrollY` is read before the app's first commit
 * (React Router's first-load scroll reset runs during it).
 */
export function revealApp(scrollY = window.scrollY): void {
  // The signed-in loading logo (public/theme-init.js) goes as soon as the app shows its first screen.
  document.documentElement.classList.remove('boot-signed-in');
  const page = prerendered();
  if (!page) {
    return;
  }
  const active = document.activeElement;
  const focusedId = active instanceof HTMLElement && page.contains(active) ? active.id : '';
  page.remove();
  document.documentElement.classList.add(HANDOFF_CLASS);
  window.scrollTo(0, scrollY);
  if (focusedId) {
    const field = document.getElementById(focusedId);
    field?.focus({ preventScroll: true });
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }
}

/** The visitor moved on to another page: entrances play as usual from here. */
export function endHandoff(): void {
  document.documentElement.classList.remove(HANDOFF_CLASS);
}
