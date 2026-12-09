import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuthStore } from '@/features/auth/auth-store';
import { useEventsConnection } from '@/lib/events/connection-store';
import { useIsOffline } from '@/lib/network-status';

/** Only after the live-updates stream has been down this long, so a normal reconnect never flashes a banner. */
const GRACE_MS = 8_000;

/** F10.1.3: live updates (new leads, the AI's changes from other tabs) paused. Publishing and domain checks
 * poll on their own meanwhile, so this is informational. The browser-offline case has its own banner. */
export function EventsConnectionBanner() {
  const status = useEventsConnection((state) => state.status);
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const browserOffline = useIsOffline();
  const [show, setShow] = useState(false);
  const disconnected = signedIn && !browserOffline && status !== 'connected';

  useEffect(() => {
    if (!disconnected) {
      return undefined;
    }
    const timer = setTimeout(() => setShow(true), GRACE_MS);
    return () => {
      clearTimeout(timer);
      setShow(false);
    };
  }, [disconnected]);

  if (!show || !disconnected) {
    return null;
  }
  return (
    <output className="flex animate-in items-center justify-center gap-2 bg-muted px-4 py-1.5 text-xs text-muted-foreground duration-500 fade-in">
      <RefreshCw aria-hidden className="size-3.5 motion-safe:animate-spin" />
      Reconnecting… new leads and changes will show up again in a moment.
    </output>
  );
}
