import type { ChatCard } from '@repo/shared/agent';

/** CE1.13.5: at most this many locks on one Unlock card. */
const MAX_CARD_PATHS = 3;

const LOCKED_RE = /(\S+) is locked by the owner/;

/** CE1.13.5: the path named in a code store lock refusal (`lockedMessage`, `droppedLockedMessage`), or null. */
export function lockedRefusalPath(message: string): string | null {
  return LOCKED_RE.exec(message)?.[1] ?? null;
}

/**
 * CE1.13.5: the Unlock card for the paths a run was refused, or null. Each path becomes the lock that holds it (the
 * file's own lock first, else the folder's), so a folder lock names the folder. Paths unlocked since are left out.
 */
export function codeLockedCard(
  refused: Iterable<string>,
  locks: readonly string[],
): Extract<ChatCard, { kind: 'code_locked' }> | null {
  const paths: string[] = [];
  for (const path of refused) {
    const lock =
      locks.find((entry) => entry === path) ??
      locks
        .filter((entry) => entry.endsWith('/') && path.startsWith(entry))
        .toSorted((a, b) => b.length - a.length)[0];
    if (lock && !paths.includes(lock)) {
      paths.push(lock);
    }
  }
  return paths.length > 0 ? { kind: 'code_locked', paths: paths.slice(0, MAX_CARD_PATHS) } : null;
}
