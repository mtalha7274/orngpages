/**
 * The setup page for connecting your own AI (`/onboarding/connect`) shows once, to a new account: opening it (then
 * connecting, or skipping) marks it seen in this browser.
 */
function key(userId: string): string {
  return `mcp-setup-seen:${userId}`;
}

export function mcpSetupSeen(userId: string): boolean {
  try {
    return localStorage.getItem(key(userId)) === '1';
  } catch {
    return false;
  }
}

export function markMcpSetupSeen(userId: string): void {
  try {
    localStorage.setItem(key(userId), '1');
  } catch {
    // Private mode: the page may show again, and Skip is one click.
  }
}
