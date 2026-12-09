/** CODE-EXPORT-PLAN CE1.13: whether `path` is locked from the AI (the file itself, or under a locked folder `src/x/`). */
export function isLockedPath(path: string, locks: readonly string[]): boolean {
  return locks.some((lock) => (lock.endsWith('/') ? path.startsWith(lock) : path === lock));
}

/** CE1.13.7: the locks after an owner renames or moves `from` to `to` (a file, or a folder when both end in `/`). */
export function moveLocks(locks: readonly string[], from: string, to: string): string[] {
  const moved = locks.map((lock) =>
    lock === from
      ? to
      : from.endsWith('/') && lock.startsWith(from)
        ? `${to}${lock.slice(from.length)}`
        : lock,
  );
  return [...new Set(moved)];
}
