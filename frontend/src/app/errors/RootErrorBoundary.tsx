import { useEffect, useLayoutEffect } from 'react';
import { useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { revealApp } from '@/lib/prerender-handoff';
import { reportError } from '@/lib/sentry';
import { NotFound } from './NotFound';
import { isNotFoundError, isStaleBuildError, reloadForNewRelease } from './route-errors';

export function RootErrorBoundary() {
  const error = useRouteError();
  const notFound = isNotFoundError(error);
  // The app failed before its first screen: show this instead of leaving the prerendered page up (MS2.6).
  useLayoutEffect(() => revealApp(), []);

  useEffect(() => {
    // A tab opened before a release asks for a file the release removed: load the new release instead.
    if (isStaleBuildError(error) && reloadForNewRelease()) return;
    if (!notFound) {
      reportError(error);
    }
  }, [error, notFound]);

  if (notFound) {
    return <NotFound />;
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
      <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
        Something went wrong
      </h1>
      <p className="mt-2 max-w-md text-muted-foreground">
        Sorry about that. Reloading the page usually fixes it.
      </p>
      <Button type="button" className="mt-6" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </main>
  );
}
