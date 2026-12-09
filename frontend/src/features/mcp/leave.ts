/** Sends the browser back to the app that asked (its own redirect URI). A module of its own so tests can stub it. */
export function leaveTo(url: string): void {
  window.location.assign(url);
}
