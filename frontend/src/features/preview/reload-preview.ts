/**
 * The open preview loads its page again (not just the site's code in place): for what only a full load brings, such as
 * the Chatbot popup's script after the Chatbot is turned on or off (it used to show only after a manual refresh).
 */
export const PREVIEW_RELOAD_EVENT = 'orngpages:preview-reload';

export function reloadPreview(): void {
  window.dispatchEvent(new Event(PREVIEW_RELOAD_EVENT));
}
