import type { ComponentProps } from 'react';
import { DataTable, Pagination } from '@/components/ui';
import { useClientPages } from './client-pages';

/** `DataTable` with paging in the browser, the pager only when there's more than one page. */
export function PagedTable<T>({
  rows,
  pageSize = 20,
  ...table
}: ComponentProps<typeof DataTable<T>> & { pageSize?: number }) {
  const paged = useClientPages(rows, pageSize);
  return (
    <>
      <DataTable<T> {...table} rows={paged.items} />
      {paged.paged && (
        <Pagination
          page={paged.page}
          pageSize={paged.pageSize}
          total={paged.total}
          onPage={paged.onPage}
        />
      )}
    </>
  );
}
