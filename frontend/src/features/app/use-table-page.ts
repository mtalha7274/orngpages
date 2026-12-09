import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { type DataEnv, recordsQuery } from './api';

export function useDebouncedSearch(value: string) {
  const [search, setSearch] = useState(value.trim());
  useEffect(() => {
    const timer = setTimeout(() => setSearch(value.trim()), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return search;
}

/** A new search or filter starts on page one, while keeping the owner's chosen page size. */
export function useTablePage(scope: string) {
  const [state, setState] = useState({ scope, page: 0, pageSize: 10 });
  const page = state.scope === scope ? state.page : 0;
  if (state.scope !== scope) {
    setState({ ...state, scope, page: 0 });
  }
  const setPage = useCallback(
    (next: number) => setState((previous) => ({ ...previous, scope, page: Math.max(0, next) })),
    [scope],
  );
  const setPageSize = useCallback(
    (pageSize: number) => setState({ scope, page: 0, pageSize }),
    [scope],
  );
  return { page, pageSize: state.pageSize, offset: page * state.pageSize, setPage, setPageSize };
}

export function useClampTablePage(
  total: number | undefined,
  pending: boolean,
  pagination: ReturnType<typeof useTablePage>,
) {
  const { page, pageSize, setPage } = pagination;
  useEffect(() => {
    if (total !== undefined && !pending && page > 0 && page * pageSize >= total) {
      setPage(Math.max(0, Math.ceil(total / pageSize) - 1));
    }
  }, [total, pending, page, pageSize, setPage]);
}

export function usePagedRecords(
  projectId: string,
  collection: string,
  search: string,
  filter?: 'hidden' | 'out',
  env: DataEnv = 'live',
) {
  const pagination = useTablePage(`${projectId}:${collection}:${search}:${filter ?? ''}:${env}`);
  const rows = useQuery(
    recordsQuery(projectId, collection, search, {
      limit: pagination.pageSize,
      offset: pagination.offset,
      ...(filter ? { filter } : {}),
      ...(env === 'preview' ? { env } : {}),
    }),
  );
  useClampTablePage(rows.data?.total, rows.isPlaceholderData, pagination);
  return { rows, pagination };
}
