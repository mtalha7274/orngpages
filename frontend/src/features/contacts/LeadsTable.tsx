import type { ContactTable } from '@repo/shared/contacts';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { formatExactTime } from '@/features/agent/format-time';
import { cn } from '@/lib/utils';
import { contactTableQuery } from './api';

type Value = ContactTable['rows'][number]['values'][string] | undefined;

const text = (value: Value) => (Array.isArray(value) ? value.join(', ') : (value ?? ''));

/** A CSV cell: quoted, and a leading `=`, `+`, `-` or `@` made inert for spreadsheets. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadCsv(table: ContactTable) {
  const header = ['Received', ...table.columns.map((column) => column.label)];
  const lines = [
    header,
    ...table.rows.map((row) => [
      row.createdAt,
      ...table.columns.map((column) => text(row.values[column.name])),
    ]),
  ].map((line) => line.map(cell).join(','));
  const blob = new Blob([`﻿${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${table.formKey}-leads.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/** CLONE-IMPORT-PLAN LF3.3: one form's leads, a column per field, sortable, with that form's CSV. */
export function LeadsTable({ projectId, formKey }: { projectId: string; formKey: string }) {
  const table = useQuery(contactTableQuery(projectId, formKey));
  const [sort, setSort] = useState<{ column: string; up: boolean }>({ column: '', up: false });
  const rows = useMemo(() => {
    const all = table.data?.rows ?? [];
    if (!sort.column) return all;
    const sorted = all.toSorted((a, b) =>
      text(a.values[sort.column]).localeCompare(text(b.values[sort.column]), undefined, {
        numeric: true,
      }),
    );
    return sort.up ? sorted : sorted.toReversed();
  }, [table.data, sort]);

  if (table.isPending) return <FullPageSpinner />;
  if (table.isError) {
    return <InlineError message="This table didn't load." onRetry={() => void table.refetch()} />;
  }
  const { columns } = table.data;
  const toggle = (column: string) =>
    setSort((current) =>
      current.column === column ? { column, up: !current.up } : { column, up: true },
    );

  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-4 py-2">
        <p className="text-xs text-muted-foreground">
          {table.data.rows.length} {table.data.rows.length === 1 ? 'lead' : 'leads'}
          {table.data.truncated && ', the newest'}
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={() => downloadCsv(table.data)}>
          <Download aria-hidden />
          CSV
        </Button>
      </div>
      <div className="overflow-x-auto border-y border-separator">
        <table className="w-full text-left text-[13px]">
          <thead className="text-xs text-muted-foreground">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.name}
                  scope="col"
                  className="px-3 py-2 font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => toggle(column.name)}
                    className="inline-flex items-center gap-1 hover:text-foreground"
                  >
                    {column.label}
                    {sort.column === column.name &&
                      (sort.up ? (
                        <ArrowUp aria-hidden className="size-3" />
                      ) : (
                        <ArrowDown aria-hidden className="size-3" />
                      ))}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-separator">
            {rows.map((row) => (
              <tr key={row.id} title={formatExactTime(row.createdAt)}>
                {columns.map((column, index) => (
                  <td
                    key={column.name}
                    className={cn('max-w-64 truncate px-3 py-2', index === 0 && 'font-medium')}
                  >
                    {index === 0 ? (
                      <Link
                        to={`/projects/${projectId}/contacts/${row.id}`}
                        className="hover:underline"
                      >
                        {text(row.values[column.name]) || 'Open'}
                      </Link>
                    ) : (
                      text(row.values[column.name])
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
