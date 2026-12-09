const DAY_MS = 86_400_000;

/** Relative time for recent messages, falling back to a short date (F7.2.4). */
export function formatRelativeTime(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const diffMs = now - date.getTime();
  const diffMin = Math.round(diffMs / 60_000);

  if (diffMin < 1) {
    return 'Just now';
  }
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatExactTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Calendar-day key for grouping messages under day separators. */
export function dayKey(iso: string): string {
  return new Date(iso).toDateString();
}

export function formatDaySeparator(iso: string, now = Date.now()): string {
  const key = dayKey(iso);
  if (key === new Date(now).toDateString()) {
    return 'Today';
  }
  if (key === new Date(now - DAY_MS).toDateString()) {
    return 'Yesterday';
  }
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}
