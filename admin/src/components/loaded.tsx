import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ErrorBox, Spinner } from './ui';

/** A part of a page with its own request: loading, what went wrong, or what came. Reading `query.data` on its own
 * makes a failed request look like an empty list. */
export function Loaded<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Spinner />;
  if (query.isError) {
    return (
      <div className="p-5">
        <ErrorBox error={query.error} />
      </div>
    );
  }
  return children(query.data);
}
