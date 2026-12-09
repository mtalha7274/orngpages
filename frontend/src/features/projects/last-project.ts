/** MULTI-PROJECT M3.4: the site the owner was last building, so pages outside a site ("Your sites", billing,
 * account) can offer "Back to builder". Remembered per tab; storage may be unavailable, which is fine. */
const KEY = 'last-project';

export function rememberProject(projectId: string): void {
  if (!projectId) {
    return;
  }
  try {
    sessionStorage.setItem(KEY, projectId);
  } catch {
    // Private mode or blocked storage: the back link just isn't offered.
  }
}

export function lastProjectId(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetProject(projectId: string): void {
  try {
    if (sessionStorage.getItem(KEY) === projectId) {
      sessionStorage.removeItem(KEY);
    }
  } catch {
    // Nothing to forget.
  }
}
