import { useEffect } from 'react';
import { useRevalidator, useRouteError } from 'react-router';
import { InlineError } from '@/components/common/InlineError';
import { isApiError } from '@/lib/api/errors';
import { reportError } from '@/lib/sentry';
import { NotFound } from './NotFound';
import {
  isNotFoundError,
  isStaleBuildError,
  reloadForNewRelease,
  teamPausedOwner,
} from './route-errors';
import { TeamPaused } from './TeamPaused';

/** Error element for a route segment: keeps the failure local and offers a retry. */
export function RouteError() {
  const error = useRouteError();
  const revalidator = useRevalidator();
  const paused = teamPausedOwner(error);
  const notFound = isNotFoundError(error) || paused !== null;

  useEffect(() => {
    // A tab opened before a release asks for a file the release removed: load the new release instead.
    if (isStaleBuildError(error) && reloadForNewRelease()) return;
    if (!notFound) {
      reportError(error);
    }
  }, [error, notFound]);

  if (paused) {
    return <TeamPaused ownerName={paused.ownerName} />;
  }
  if (notFound) {
    return <NotFound />;
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-10">
      <h1 className="sr-only">Something went wrong</h1>
      <InlineError
        message={isApiError(error) ? error.message : 'This page failed to load.'}
        onRetry={() => void revalidator.revalidate()}
      />
    </main>
  );
}
