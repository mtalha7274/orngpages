import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/features/auth/auth-store';
import { useEventsConnection } from '@/lib/events/connection-store';
import { emitServerEvent } from '@/lib/events/event-bus';

const HIDDEN_CLOSE_MS = 30 * 60 * 1000;

/**
 * Mounted once for the whole app (F10.1.1). Opens `/events` while authenticated, tears it down on logout, and
 * force-reconnects after the tab has been hidden for more than 30 minutes.
 */
export function EventsProvider({ children }: { children: ReactNode }) {
  const status = useAuthStore((state) => state.status);
  const accessToken = useAuthStore((state) => state.accessToken);
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const hiddenSinceRef = useRef<number | null>(null);

  useEffect(() => {
    if (status !== 'authenticated') {
      useEventsConnection.getState().setStatus('offline');
      if (status === 'anonymous')
        void import('@/lib/sse/events-stream').then((m) => m.resetEventsCursor());
      return undefined;
    }

    const controller = new AbortController();
    useEventsConnection.getState().setStatus('reconnecting');

    // Dynamically imported: `@microsoft/fetch-event-source` is ~17KB gzip, and this provider mounts once for the
    // whole app (not behind a lazy route like the chat stream is) — a static import here would put it on the
    // initial dashboard bundle for every page load, authenticated or not (F0.6.2 budget).
    void import('@/lib/sse/events-stream').then(({ openEventsStream }) => {
      if (controller.signal.aborted) {
        return;
      }
      return openEventsStream({
        signal: controller.signal,
        onOpen: () => useEventsConnection.getState().setStatus('connected'),
        onDisconnect: () => useEventsConnection.getState().setStatus('reconnecting'),
        onEvent: emitServerEvent,
      });
    });

    return () => controller.abort();
    // `reconnectNonce` intentionally isn't read: bumping it after 30 min hidden is the whole point of this dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, accessToken, reconnectNonce]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenSinceRef.current = Date.now();
        return;
      }
      const hiddenFor = hiddenSinceRef.current ? Date.now() - hiddenSinceRef.current : 0;
      hiddenSinceRef.current = null;
      if (hiddenFor > HIDDEN_CLOSE_MS) {
        setReconnectNonce((value) => value + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  return children;
}
