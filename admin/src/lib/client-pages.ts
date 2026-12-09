import { useState } from 'react';

/**
 * A list the API sends whole, shown a page at a time (you, 2026-12-07: every admin list pages). Use with
 * `Pagination` from the UI kit; the page is kept in range when the list shrinks.
 */
export function useClientPages<T>(rows: readonly T[], pageSize = 20) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  return {
    items: rows.slice((current - 1) * pageSize, current * pageSize),
    page: current,
    pageSize,
    total: rows.length,
    /** Only worth showing when there's more than one page. */
    paged: rows.length > pageSize,
    onPage: setPage,
  };
}
