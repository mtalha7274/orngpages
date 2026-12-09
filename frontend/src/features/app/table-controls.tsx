import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';

/** A filter beside the search box, the same height and corners as it. */
export const FILTER_SELECT_CLASS =
  'h-8 rounded-full border border-foreground/10 bg-neutral-button px-3 text-[13px] outline-none focus-visible:border-ring';

export function TableToolbar({
  label,
  search,
  onSearch,
  onRefresh,
  onExport,
  refreshing = false,
  children,
  action,
}: {
  label: string;
  search: string;
  onSearch: (value: string) => void;
  onRefresh: () => void;
  onExport: () => Promise<void>;
  refreshing?: boolean;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const [exporting, setExporting] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div className="flex min-w-48 flex-1 flex-wrap items-center gap-2 has-[select]:basis-80">
        <label className="flex h-8 w-44 max-w-full items-center gap-2 rounded-full border border-foreground/10 bg-neutral-button px-3 transition-colors focus-within:border-ring @sm:w-56">
          <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="search"
            maxLength={100}
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={`Search ${label.toLowerCase()}…`}
            aria-label={`Search ${label.toLowerCase()}`}
            className="w-full min-w-0 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
        </label>
        {children}
      </div>
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label="Refresh table"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw aria-hidden className={refreshing ? 'animate-spin' : undefined} />
          Refresh
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={exporting}
          aria-label={`Export ${label.toLowerCase()} as CSV`}
          onClick={() => {
            setExporting(true);
            void onExport()
              .catch(() => toast.error("The export didn't download. Try again."))
              .finally(() => setExporting(false));
          }}
        >
          <Download aria-hidden />
          {exporting ? 'Exporting…' : 'Export CSV'}
        </Button>
        {action}
      </div>
    </div>
  );
}

export function TablePagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
  disabled = false,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  disabled?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages - 1);
  const start = Math.max(0, Math.min(current - 2, pages - 5));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-muted-foreground">
      <output aria-live="polite" className="tabular-nums">
        {total === 0
          ? '0 rows'
          : `${current * pageSize + 1}–${Math.min((current + 1) * pageSize, total)} of ${total} ${total === 1 ? 'row' : 'rows'}`}
      </output>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          Rows per page
          <select
            aria-label="Rows per page"
            value={pageSize}
            disabled={disabled}
            onChange={(event) => onPageSize(Number(event.target.value))}
            className="h-7 rounded-full border border-foreground/10 bg-neutral-button px-2.5 text-foreground outline-none focus-visible:border-ring"
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <nav aria-label="Table pages" className="flex items-center gap-0.5">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="First page"
            disabled={disabled || current === 0}
            onClick={() => onPage(0)}
          >
            <ChevronsLeft aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Previous page"
            disabled={disabled || current === 0}
            onClick={() => onPage(current - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          {Array.from({ length: Math.min(5, pages) }, (_, index) => start + index).map((index) => (
            <Button
              type="button"
              key={index}
              size="icon-xs"
              variant={index === current ? 'secondary' : 'ghost'}
              aria-label={`Page ${index + 1}`}
              aria-current={index === current ? 'page' : undefined}
              disabled={disabled}
              onClick={() => onPage(index)}
            >
              {index + 1}
            </Button>
          ))}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Next page"
            disabled={disabled || current >= pages - 1}
            onClick={() => onPage(current + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Last page"
            disabled={disabled || current >= pages - 1}
            onClick={() => onPage(pages - 1)}
          >
            <ChevronsRight aria-hidden />
          </Button>
        </nav>
      </div>
    </div>
  );
}
