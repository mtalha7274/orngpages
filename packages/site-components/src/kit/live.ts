/**
 * One live stream per page. Every `useLiveQuery` on the page shares it: the stream carries each collection they watch
 * (`/_api/v1/live?c=a,b`) and tags each change with its collection. A page that watched four collections used to
 * hold four streams, and a reload or a second tab ran past the server's per-person cap, so live updates stopped.
 */

export interface LiveSource {
  readyState: number;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

export interface LiveHubOptions {
  /** The stream's address for these collections (sorted, at least one). */
  url: (collections: string[]) => string;
  /** `new EventSource(url)`; tests pass a fake. */
  open?: (url: string) => LiveSource;
  /** How long a change to the watched set waits for others before the stream reopens (a screen mounts its hooks
   * together). */
  debounceMs?: number;
}

/** EventSource's CLOSED: the browser gave up (a refused or failed response) and won't reconnect by itself. */
const CLOSED = 2;
const MAX_RETRY_MS = 30_000;

function payload(event: MessageEvent<string>): Record<string, unknown> {
  try {
    const value = JSON.parse(event.data) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createLiveHub(options: LiveHubOptions) {
  const open = options.open ?? ((url: string): LiveSource => new EventSource(url));
  const debounceMs = options.debounceMs ?? 50;
  const watchers = new Map<string, Set<() => void>>();
  let source: LiveSource | null = null;
  let key = '';
  let pending: ReturnType<typeof setTimeout> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;

  const notify = (collection?: string) => {
    for (const [name, listeners] of watchers) {
      if (collection !== undefined && name !== collection) continue;
      for (const listener of Array.from(listeners)) listener();
    }
  };

  const connect = () => {
    const names = key.split(',');
    const current = open(options.url(names));
    source = current;
    current.addEventListener('ready', (event) => {
      if (source !== current) return;
      failures = 0;
      // A stream that picked up where it left off replays what it missed; a new one can't, so every watcher re-reads.
      if (payload(event).resumed !== true) notify();
    });
    current.addEventListener('change', (event) => {
      if (source !== current) return;
      const collection = payload(event).collection;
      // A change without a collection (an older server) re-reads everything watched.
      notify(typeof collection === 'string' ? collection : undefined);
    });
    current.addEventListener('error', () => {
      // The browser reconnects a dropped stream itself; a refused one (too many streams, a server error) is ours to
      // retry, a little later each time.
      if (source !== current || current.readyState !== CLOSED) return;
      source = null;
      const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** failures++);
      retry = setTimeout(() => {
        retry = null;
        if (!source && key) connect();
      }, delay);
    });
  };

  const sync = () => {
    pending = null;
    const next = [...watchers.keys()].toSorted().join(',');
    if (next === key && (source || retry || !next)) return;
    source?.close();
    source = null;
    if (retry) clearTimeout(retry);
    retry = null;
    failures = 0;
    key = next;
    if (key) connect();
  };

  const schedule = () => {
    if (pending) clearTimeout(pending);
    pending = setTimeout(sync, debounceMs);
  };

  return {
    /** Calls `listener` when `collection` changes; returns the unsubscribe. */
    watch(collection: string, listener: () => void): () => void {
      let listeners = watchers.get(collection);
      if (!listeners) {
        listeners = new Set();
        watchers.set(collection, listeners);
        schedule();
      }
      listeners.add(listener);
      return () => {
        const current = watchers.get(collection);
        if (!current?.delete(listener) || current.size > 0) return;
        watchers.delete(collection);
        schedule();
      };
    },
    /** Opens the stream again (the session changed, so what the person may see did too). */
    reopen(): void {
      key = '';
      schedule();
    },
    /** The collections the open stream carries ('' when none), for tests. */
    get watching(): string {
      return source ? key : '';
    },
  };
}
