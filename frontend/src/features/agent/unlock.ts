/** CE1.13.5: how a lock reads in the chat ("src/sections/Hero.tsx", "the src/ui folder"). */
export function lockLabel(path: string): string {
  return path.endsWith('/') ? `the ${path.slice(0, -1)} folder` : path;
}

/** CE1.13.5: the message the Unlock card sends so the AI carries on ("I unlocked src/a.tsx and src/b.tsx. Go ahead."). */
export function unlockFollowUp(paths: readonly string[]): string {
  const labels = paths.map(lockLabel);
  const list =
    labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}` : labels[0];
  return `I unlocked ${list}. Go ahead.`;
}

/** CE1.13.5: the lock list without the card's paths, or null when none of them is locked any more. */
export function locksWithout(
  current: readonly string[],
  paths: readonly string[],
): string[] | null {
  const next = current.filter((lock) => !paths.includes(lock));
  return next.length === current.length ? null : next;
}
