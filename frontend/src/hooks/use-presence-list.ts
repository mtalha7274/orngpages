import { useLayoutEffect, useRef, useState } from 'react';

export interface PresenceEntry<T> {
  key: string;
  item: T;
  /** Removed from the list: still shown while it folds away. */
  leaving: boolean;
}

/**
 * A list that keeps removed items for `exitMs` (marked `leaving`) so they can animate out, in their old place.
 * New items simply appear; pair with `AnimatedRow`, which fades and unfolds them on mount.
 */
export function usePresenceList<T>(
  items: T[],
  keyOf: (item: T) => string,
  exitMs = 300,
): PresenceEntry<T>[] {
  const [entries, setEntries] = useState<PresenceEntry<T>[]>(() =>
    items.map((item) => ({ key: keyOf(item), item, leaving: false })),
  );
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useLayoutEffect(() => {
    const next = new Map(items.map((item) => [keyOf(item), item]));
    setEntries((previous) => {
      const merged: PresenceEntry<T>[] = items.map((item) => ({
        key: keyOf(item),
        item,
        leaving: false,
      }));
      // Put each removed item back where it was, after the item that came before it.
      previous.forEach((entry, index) => {
        if (next.has(entry.key)) return;
        const before = previous[index - 1]?.key;
        const at = before ? merged.findIndex((other) => other.key === before) + 1 : 0;
        merged.splice(at, 0, { ...entry, leaving: true });
      });
      return merged;
    });
    for (const [key, timer] of timers.current) {
      if (next.has(key)) {
        clearTimeout(timer);
        timers.current.delete(key);
      }
    }
    // keyOf is expected to be stable in what it returns; only the items matter here.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  useLayoutEffect(() => {
    for (const entry of entries) {
      if (!entry.leaving || timers.current.has(entry.key)) continue;
      timers.current.set(
        entry.key,
        setTimeout(() => {
          timers.current.delete(entry.key);
          setEntries((current) =>
            current.filter((other) => !(other.key === entry.key && other.leaving)),
          );
        }, exitMs),
      );
    }
  }, [entries, exitMs]);

  useLayoutEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, []);

  return entries;
}
