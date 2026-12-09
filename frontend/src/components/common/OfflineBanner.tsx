import { WifiOff } from 'lucide-react';
import { useIsOffline } from '@/lib/network-status';

export function OfflineBanner() {
  const isOffline = useIsOffline();
  if (!isOffline) {
    return null;
  }

  return (
    <output className="flex animate-in items-center justify-center gap-2 bg-warning-soft px-4 py-2 text-sm text-warning-soft-foreground duration-500 ease-spring fade-in slide-in-from-top-2">
      <WifiOff aria-hidden className="size-4" />
      You're offline. Some things won't work until your connection is back.
    </output>
  );
}
