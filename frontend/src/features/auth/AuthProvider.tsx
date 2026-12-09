import { PRODUCT_NAME } from '@repo/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';
import { InlineError } from '@/components/common/InlineError';
import { useAuthStore } from './auth-store';
import { bootstrapSession, listenToOtherTabs, startProactiveRefresh } from './session';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const sessionCheckFailed = useAuthStore((state) => state.sessionCheckFailed);

  useEffect(() => {
    void bootstrapSession();
  }, []);
  useEffect(() => startProactiveRefresh(), []);
  useEffect(() => listenToOtherTabs(), []);

  // Signed out (here, in another tab, or by an expired session): drop everything cached for that owner.
  useEffect(
    () =>
      useAuthStore.subscribe((state, previous) => {
        if (previous.status === 'authenticated' && state.status === 'anonymous') {
          queryClient.clear();
        }
      }),
    [queryClient],
  );

  // Retry the session check automatically when the connection comes back.
  useEffect(() => {
    const retry = () => void bootstrapSession();
    if (sessionCheckFailed) {
      window.addEventListener('online', retry);
    }
    return () => window.removeEventListener('online', retry);
  }, [sessionCheckFailed]);

  if (sessionCheckFailed) {
    return (
      <main className="flex min-h-dvh items-center justify-center px-4">
        <div className="w-full max-w-md">
          <h1 className="sr-only">Can't connect</h1>
          <InlineError
            title={`We can't reach ${PRODUCT_NAME} right now`}
            message="Check your internet connection. We'll try again when you're back online."
            onRetry={() => void bootstrapSession()}
          />
        </div>
      </main>
    );
  }

  return children;
}
