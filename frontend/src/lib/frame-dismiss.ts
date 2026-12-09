/**
 * A click inside an iframe (the builder's preview) never reaches this document, so open popovers and menus don't
 * see it as a click outside and stay open. When focus moves into an iframe, send them the `pointerdown` outside
 * they listen for (Radix closes on it). Returns the cleanup.
 */
function onBlur() {
  // The iframe becomes the active element just after the window loses focus.
  setTimeout(() => {
    if (document.activeElement instanceof HTMLIFrameElement) {
      // Not the left button (0): Radix would wait for a `click` that the iframe kept for itself.
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: -1 }));
    }
  }, 0);
}

export function dismissLayersOnFrameFocus(): () => void {
  window.addEventListener('blur', onBlur);
  return () => window.removeEventListener('blur', onBlur);
}
