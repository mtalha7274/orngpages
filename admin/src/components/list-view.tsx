import type { AdminPage } from '@repo/shared/admin';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, downloadCsv } from '@/lib/api';
import {
  Button,
  Card,
  type Column,
  DataTable,
  ErrorBox,
  Input,
  Pagination,
  Select,
  Spinner,
} from './ui';

export interface FilterDef {
  name: string;
  label: string;
  options: { value: string; label: string }[];
}

type ListState = Record<string, string>;

/** List state lives in the URL on list pages (shareable, back button) and in memory inside detail pages. */
function useListState(local: boolean): [ListState, (patch: ListState) => void] {
  const [params, setParams] = useSearchParams();
  const [memory, setMemory] = useState<ListState>({});
  if (local) {
    return [memory, (patch) => setMemory((current) => clean({ ...current, ...patch }))];
  }
  return [
    Object.fromEntries(params),
    (patch) => setParams(clean({ ...Object.fromEntries(params), ...patch }), { replace: true }),
  ];
}

function clean(state: ListState): ListState {
  return Object.fromEntries(Object.entries(state).filter(([, value]) => value !== ''));
}

const NO_FILTERS: FilterDef[] = [];
const NO_FIXED: Record<string, string> = {};

/** ADMIN-PLAN §2: every table has server-side paging, search, filters, sorting and CSV export. */
export function ListView<T>({
  title,
  path,
  columns,
  rowKey,
  onRowClick,
  filters = NO_FILTERS,
  fixed = NO_FIXED,
  search = 'Search',
  local = false,
  pageSize = 50,
  actions,
  empty,
}: {
  title?: ReactNode;
  path: string;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  filters?: FilterDef[];
  /** Always-on query values (e.g. `userId` on a user's page). */
  fixed?: Record<string, string>;
  search?: string | false;
  local?: boolean;
  pageSize?: number;
  actions?: ReactNode;
  empty?: ReactNode;
}) {
  const [state, update] = useListState(local);
  const [draft, setDraft] = useState(state.q ?? '');
  const page = Number(state.page ?? '1') || 1;
  const query = { ...state, ...fixed, page, pageSize };
  const list = useQuery({
    queryKey: [path, query],
    queryFn: () => api<AdminPage<T>>(path, { query }),
    placeholderData: keepPreviousData,
  });
  const csv = useMutation({ mutationFn: () => downloadCsv(path, { ...state, ...fixed }) });

  const csvButton = (
    <>
      {actions}
      <Button size="sm" disabled={csv.isPending} onClick={() => csv.mutate()}>
        <Download className="size-3.5" aria-hidden /> {csv.isPending ? 'Exporting…' : 'Export CSV'}
      </Button>
    </>
  );

  const sortBy = (key: string) =>
    update({
      sort: key,
      dir: state.sort === key && state.dir !== 'asc' ? 'asc' : 'desc',
      page: '',
    });

  return (
    <Card
      title={title}
      padded={false}
      // With a title, the export sits in the card header; without one, at the end of the filter row.
      actions={title ? csvButton : undefined}
    >
      {(search !== false || filters.length > 0 || !title) && (
        <div className="border-line/70 flex flex-wrap items-end gap-2 border-b px-5 py-3">
          {search !== false && (
            <form
              className="relative min-w-56 flex-1"
              onSubmit={(event) => {
                event.preventDefault();
                update({ q: draft.trim(), page: '' });
              }}
            >
              <Search
                className="pointer-events-none absolute top-3 left-3.5 size-4 text-muted"
                aria-hidden
              />
              <Input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() =>
                  draft.trim() !== (state.q ?? '') && update({ q: draft.trim(), page: '' })
                }
                placeholder={search}
                className="rounded-full pl-9"
                aria-label={search}
              />
            </form>
          )}
          {filters.map((filter) => (
            <Select
              key={filter.name}
              aria-label={filter.label}
              className="w-auto min-w-36 rounded-full"
              value={state[filter.name] ?? ''}
              onChange={(event) => update({ [filter.name]: event.target.value, page: '' })}
              options={[{ value: '', label: `${filter.label}: all` }, ...filter.options]}
            />
          ))}
          {!title && <div className="ml-auto flex gap-1.5 self-center">{csvButton}</div>}
        </div>
      )}
      {csv.isError && (
        <div className="px-5 pt-4 transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0">
          <ErrorBox error={csv.error} />
        </div>
      )}
      {list.isPending ? (
        <Spinner />
      ) : list.isError ? (
        <div className="p-5">
          <ErrorBox error={list.error} />
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={list.data.items}
            rowKey={rowKey}
            onRowClick={onRowClick}
            sort={{ key: state.sort, dir: state.dir === 'asc' ? 'asc' : 'desc' }}
            onSort={sortBy}
            empty={empty}
          />
          <Pagination
            page={list.data.page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onPage={(next) => update({ page: String(next) })}
          />
        </>
      )}
    </Card>
  );
}

export const YES_NO = (label: string, name: string): FilterDef => ({
  name,
  label,
  options: [
    { value: 'true', label: `${label}: yes` },
    { value: 'false', label: `${label}: no` },
  ],
});
