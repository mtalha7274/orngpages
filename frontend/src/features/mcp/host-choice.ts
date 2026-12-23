import { isMcpHostId, type McpHostId } from '@repo/shared/mcp';

/** The app this account picked last (MF3.2: the next project opens on the same app). Kept in this browser. */
function storageKey(userId: string): string {
  return `mcp-host:${userId}`;
}

export function readHostChoice(userId: string | undefined): McpHostId | null {
  if (!userId) return null;
  try {
    const stored = localStorage.getItem(storageKey(userId));
    return isMcpHostId(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function saveHostChoice(userId: string | undefined, id: McpHostId | null): void {
  if (!userId) return;
  try {
    if (id) localStorage.setItem(storageKey(userId), id);
    else localStorage.removeItem(storageKey(userId));
  } catch {
    // Private mode: the choice just isn't remembered.
  }
}
