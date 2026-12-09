import { type ServerEvent, ServerEventSchema } from '@repo/shared';
import { fetchEventSource } from '@microsoft/fetch-event-source';
import { useAuthStore } from '@/features/auth/auth-store';
import { refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';

export interface OpenEventsStreamOptions {
  signal: AbortSignal;
  onEvent: (event: ServerEvent) => void;
  onOpen: () => void;
  onDisconnect: () => void;
}

function buildUrl(path: string): string {
  return new URL(`${env.VITE_API_BASE_URL}${path}`, window.location.origin).toString();
}

function parseJson(data: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(data);
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return undefined;
  }
}

/**
 * The last event this tab got, kept across streams (2026-12-08): a new stream (a refreshed sign-in, the API restarted)
 * sends it as `Last-Event-ID`, so the server replays what was sent in between instead of the page missing it.
 */
let lastEventId: string | undefined;

/** Signed out: the next account starts from its own events. */
export function resetEventsCursor(): void {
  lastEventId = undefined;
}

/**
 * Opens the persistent `/events` stream (F10.1.1). Unlike the chat turn stream, this one *wants*
 * fetch-event-source's built-in retry-with-backoff-and-jitter — a dropped connection here just means
 * "reconnecting", not something the caller needs to recover from — so `onerror` returns rather than throws.
 * `Last-Event-ID` replay is handled by the library itself from each event's `id:` field.
 */
export function openEventsStream({
  signal,
  onEvent,
  onOpen,
  onDisconnect,
}: OpenEventsStreamOptions): void {
  const accessToken = useAuthStore.getState().accessToken;

  void fetchEventSource(buildUrl('/events'), {
    credentials: 'include',
    signal,
    openWhenHidden: true,
    headers: {
      Accept: 'text/event-stream',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
    },
    async onopen(response) {
      if (!response.ok) {
        onDisconnect();
        // 2026-12-08: the sign-in expired while the stream was down (it lasts 15 minutes). Retrying with it fails
        // forever, so refresh it: the new token reopens the stream (EventsProvider), from `lastEventId`.
        if (response.status === 401) await refreshAccessToken().catch(() => false);
        throw new Error(`Events stream failed to open (${response.status})`);
      }
      onOpen();
    },
    onmessage(message) {
      if (message.id) lastEventId = message.id;
      if (!message.event) {
        return;
      }
      const payload = parseJson(message.data);
      if (payload === undefined) {
        return;
      }
      const parsed = ServerEventSchema.safeParse({ type: message.event, ...payload });
      if (parsed.success) {
        onEvent(parsed.data);
      }
    },
    onerror() {
      onDisconnect();
      // Returning undefined (not throwing) keeps the library's own retry loop running.
      return undefined;
    },
  }).catch(() => {
    // Aborted (logout, unmount) or the library gave up entirely; either way there's nothing more to do here.
  });
}
