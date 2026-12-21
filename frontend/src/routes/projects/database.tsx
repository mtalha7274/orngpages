import type { AppCollectionSummary, OwnerRecord } from '@repo/shared/app';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus, Table2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { HelpTip } from '@/components/common/HelpTip';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { DataHomeNote } from '@/features/data-link/DataHomeNote';
import { appOverviewQuery, type DataEnv, recordsQuery } from '@/features/app/api';
import { SupabaseDataNote } from '@/features/backend/OnSupabase';
import { useBuiltInBackend } from '@/features/capabilities/api';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { BackToDatabase } from '@/features/app/BackToDatabase';
import { DataEnvSwitch } from '@/features/app/DataEnvSwitch';
import { formatMoney } from '@/features/app/money';
import { RecordSheet } from '@/features/app/RecordSheet';
import { SampleBadge } from '@/features/app/SampleBadge';
import { TableToolbar, TablePagination } from '@/features/app/table-controls';
import { downloadTableCsv } from '@/features/app/table-export';
import { useDebouncedSearch, usePagedRecords } from '@/features/app/use-table-page';
import { UsageMeter } from '@/features/app/UsageMeter';
import { useCanAskAi } from '@/features/auth/hooks';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { useProject } from '@/features/projects/use-project';

const ASK_FOR_TABLES =
  'Which parts of my project should be tables I can edit (like products, a menu, a team or events)? Set them up with a few samples.';

/**
 * Cloud → Database: the data a project stores, as tables the owner can edit (BUILD-DEPTH-PLAN BD3.3). Every project
 * has it; one without data yet says how the AI sets tables up. A store's products, categories and orders are here too:
 * the Store page is an easier view of the same data, not a separate place for it.
 */
export function Component() {
  const project = useProject();
  const builtIn = useBuiltInBackend(project.id);
  if (!(project.capabilities ?? []).includes('database')) {
    return (
      <>
        {builtIn && <SupabaseDataNote projectId={project.id} />}
        <CapabilityOff capability="database" />
      </>
    );
  }
  return (
    <>
      <SupabaseDataNote projectId={project.id} />
      <DataHomeNote projectId={project.id} kind="records" />
      <DatabaseView />
    </>
  );
}

function DatabaseView() {
  const project = useProject();
  const { collection } = useParams();
  const [env, setEnv] = useState<DataEnv>(project.status === 'PUBLISHED' ? 'live' : 'preview');
  const overview = useQuery(appOverviewQuery(project.id, true, env));

  if (overview.isPending) {
    return <FullPageSpinner />;
  }
  if (overview.isError) {
    return <InlineError message="Your data didn't load." onRetry={() => void overview.refetch()} />;
  }
  // A store's orders come as a table too (the server lists them with the schema's tables).
  const tables = overview.data.collections;
  const table = collection ? tables.find((entry) => entry.name === collection) : undefined;
  const switches = (
    <>
      <UsageMeter kind="records" env={env} />
      <DataEnvSwitch env={env} onChange={setEnv} className="ml-0" />
    </>
  );

  // One table, opened from the overview: the way back, its name and its rows (the count is in the pagination).
  if (table) {
    // Owner content is one set whatever the switch says, so only visitor data shows Preview and Live.
    const visitorData = table.kind === 'user-data';
    return (
      <div className="@container flex min-w-0 flex-col">
        <PageHeader
          back={<BackToDatabase projectId={project.id} />}
          title={table.label}
          actions={visitorData ? switches : <UsageMeter kind="records" env="live" />}
        />
        <TableView
          key={`${table.name}:${env}`}
          projectId={project.id}
          table={table}
          tables={tables}
          currency={overview.data.currency}
          env={env}
        />
      </div>
    );
  }

  // The overview: every table as a compact card; the rows are one click away.
  return (
    <div className="@container flex min-w-0 flex-col">
      <PageHeader
        title="Database"
        help="The data your project keeps, as tables. Open one to see and edit its rows."
        actions={tables.length > 0 ? switches : undefined}
      />
      {tables.length === 0 ? (
        <EmptyDatabase projectId={project.id} />
      ) : (
        <ul aria-label="Tables" className="grid gap-2.5 px-4 pb-6 @lg:px-6 @xl:grid-cols-2">
          {tables.map((entry) => (
            <li key={entry.name}>
              <Link
                to={`/projects/${project.id}/database/${encodeURIComponent(entry.name)}`}
                className="group flex items-center gap-3 rounded-xl border border-foreground/[0.08] bg-card p-3 transition-colors hover:bg-foreground/[0.03]"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-foreground/[0.05]">
                  <Table2 aria-hidden className="size-4 text-muted-foreground" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{entry.label}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {entry.count} {entry.count === 1 ? 'row' : 'rows'}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A page's title, what it is behind a question mark, and its controls on the right (the way back above it on a
 * table). */
function PageHeader({
  back,
  title,
  help,
  actions,
}: {
  back?: ReactNode;
  title: string;
  help?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-5 pb-4 @lg:px-6">
      <div className="flex min-w-0 flex-col gap-1">
        {back}
        <div className="flex min-w-0 items-center gap-1.5">
          <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
          {help && <HelpTip label={title}>{help}</HelpTip>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

function EmptyDatabase({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  // YOUR-AI-PLAN YA3.6: the AI chat, or the message field to the owner's own AI.
  const builderChat = useCanAskAi();
  return (
    <PanelEmpty
      capability="database"
      title="No tables yet"
      description="Tables hold what you keep updating, like a menu or a team."
      action={
        builderChat && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              useDraftPrefillStore.getState().prefill(ASK_FOR_TABLES, projectId);
              void navigate(`/projects/${projectId}`);
            }}
          >
            Ask the AI
          </Button>
        )
      }
    />
  );
}

/** The title first, followed by every visible field in schema order. */
function columnsOf(
  table: AppCollectionSummary,
): [string, AppCollectionSummary['fields'][string]][] {
  const fields = Object.entries(table.fields).filter(([, field]) => !field.hidden);
  const title = fields.filter(([name]) => name === table.titleField);
  return [...title, ...fields.filter(([name]) => name !== table.titleField)];
}

function cell(type: string, value: unknown, currency: string): string {
  if (value === null || value === undefined || value === '') {
    return '';
  }
  switch (type) {
    case 'money':
      return typeof value === 'number' ? formatMoney(value, currency) : JSON.stringify(value);
    case 'boolean':
      return value ? 'Yes' : 'No';
    case 'image':
      return Array.isArray(value)
        ? `${value.length} image${value.length === 1 ? '' : 's'}`
        : 'Image';
    default:
      if (Array.isArray(value)) {
        return value
          .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
          .join(', ');
      }
      return typeof value === 'string' ? value : JSON.stringify(value);
  }
}

function imageOf(value: unknown): string | undefined {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first ? first : undefined;
}

function TableView({
  projectId,
  table,
  tables,
  currency,
  env,
}: {
  projectId: string;
  table: AppCollectionSummary;
  tables: AppCollectionSummary[];
  currency: string | null;
  env: DataEnv;
}) {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedSearch(searchInput);
  // Owner content is one set (the preview shows it too); visitor data is the preview's test data or the live app's.
  const tableEnv: DataEnv = table.kind === 'user-data' ? env : 'live';
  const { rows, pagination } = usePagedRecords(projectId, table.name, search, undefined, tableEnv);
  const columns = columnsOf(table);
  /** The open row: undefined closed, null a new one. */
  const [open, setOpen] = useState<OwnerRecord | null | undefined>(undefined);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <h2 className="sr-only">{table.label}</h2>
      <TableToolbar
        label={table.label}
        search={searchInput}
        onSearch={setSearchInput}
        onRefresh={() => {
          void rows.refetch();
        }}
        refreshing={rows.isFetching}
        onExport={() =>
          downloadTableCsv(
            `${table.name}.csv`,
            columns.map(([name, field]) => field.label ?? name),
            async (offset) => {
              const result = await queryClient.fetchQuery(
                recordsQuery(projectId, table.name, search, {
                  limit: 100,
                  offset,
                  env: tableEnv,
                }),
              );
              return {
                rows: result.records.map((record) => columns.map(([name]) => record[name])),
                total: result.total,
              };
            },
          )
        }
        action={
          <Button type="button" size="sm" onClick={() => setOpen(null)}>
            <Plus aria-hidden /> Add row
          </Button>
        }
      />
      {rows.isPending ? (
        <FullPageSpinner />
      ) : rows.isError ? (
        <InlineError message="The rows didn't load." onRetry={() => void rows.refetch()} />
      ) : rows.data.records.length === 0 ? (
        <PanelEmpty
          capability="database"
          title={search ? 'No rows match' : 'No rows yet'}
          description={
            !search && tableEnv === 'preview'
              ? 'Try your app in the preview, or add a test row.'
              : undefined
          }
        />
      ) : (
        <div className="database-grid">
          <table className="w-full text-left text-[13px]">
            <caption className="sr-only">{table.label}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-12 text-center">
                  #
                </th>
                {columns.map(([name, field]) => (
                  <th key={name} scope="col" className="min-w-40">
                    {field.label ?? name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.data.records.map((record: OwnerRecord, rowIndex) => (
                <tr
                  key={record.id}
                  className="cursor-pointer hover:bg-mist/50"
                  onClick={() => setOpen(record)}
                >
                  <th
                    scope="row"
                    className="text-center font-normal text-muted-foreground tabular-nums"
                  >
                    {pagination.offset + rowIndex + 1}
                  </th>
                  {columns.map(([name, field], index) => (
                    <td
                      key={name}
                      className="max-w-64 truncate"
                      title={cell(field.type, record[name], currency ?? 'USD')}
                    >
                      {index === 0 ? (
                        <button
                          type="button"
                          className="inline-flex max-w-full items-center gap-2 text-left font-medium"
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpen(record);
                          }}
                        >
                          <span className="truncate">
                            {cell(field.type, record[name], currency ?? 'USD') || 'Untitled'}
                          </span>
                          {record.sample && <SampleBadge />}
                        </button>
                      ) : (
                        <span className="inline-flex max-w-full items-center gap-2">
                          <span className="truncate">
                            {field.type === 'image' && imageOf(record[name]) ? (
                              <img
                                src={imageOf(record[name])}
                                alt=""
                                className="size-7 rounded-md object-cover"
                                loading="lazy"
                              />
                            ) : (
                              cell(field.type, record[name], currency ?? 'USD')
                            )}
                          </span>
                          {index === 0 && record.sample && <SampleBadge />}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!rows.isPending && !rows.isError && (
        <TablePagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={rows.data.total}
          onPage={pagination.setPage}
          onPageSize={pagination.setPageSize}
          disabled={rows.isPlaceholderData}
        />
      )}
      {open !== undefined && (
        <RecordSheet
          key={open?.id ?? 'new'}
          projectId={projectId}
          table={table}
          tables={tables}
          record={open}
          env={tableEnv}
          currency={currency}
          open
          onOpenChange={(next) => !next && setOpen(undefined)}
        />
      )}
    </div>
  );
}
