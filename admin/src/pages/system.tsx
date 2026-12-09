import type { AdminSystem } from '@repo/shared/admin';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { MoreOptions } from '@/components/more-options';
import {
  Badge,
  Card,
  cx,
  DataTable,
  ErrorBox,
  KeyValues,
  PageHeader,
  Spinner,
} from '@/components/ui';
import { api } from '@/lib/api';
import { count } from '@/lib/format';
import { useMeta } from '@/lib/meta';

export function SystemPage() {
  const meta = useMeta();
  const system = useQuery({
    queryKey: ['system'],
    queryFn: () => api<AdminSystem>('/system'),
    refetchInterval: 15_000,
  });
  return (
    <>
      <PageHeader
        title="System"
        subtitle="Refreshes every 15 seconds."
        actions={
          meta?.bullBoardUrl ? (
            <a
              className="bg-panel inline-flex h-9 items-center gap-1.5 rounded-full border border-pebble px-4 text-sm font-semibold hover:bg-mist"
              href={meta.bullBoardUrl}
              target="_blank"
              rel="noreferrer"
            >
              Bull Board <ExternalLink className="size-3.5" aria-hidden />
            </a>
          ) : null
        }
      />
      {system.isPending ? (
        <Spinner />
      ) : system.isError ? (
        <ErrorBox error={system.error} />
      ) : (
        <>
          {/* Health and the queues, one card: is everything up and moving. */}
          <Card title="Health and queues" padded={false}>
            <div className="px-5 pt-3 pb-4">
              {/* One row (you, 2026-12-07): each check a pill with a dot; its detail on hover, or shown when down. */}
              <ul aria-label="Health" className="flex flex-wrap gap-2 text-[0.8125rem]">
                {system.data.checks.map((check) => (
                  <li
                    key={check.name}
                    title={check.detail ? `${check.name}: ${check.detail}` : undefined}
                    className={cx(
                      'flex items-center gap-2 rounded-full px-3 py-1',
                      check.ok
                        ? 'bg-ok-soft text-ok-soft-foreground'
                        : 'bg-danger-soft text-danger',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx('size-1.5 rounded-full', check.ok ? 'bg-ok' : 'bg-danger')}
                    />
                    {check.name}
                    <span className="sr-only">{check.ok ? ' ok' : ' down'}</span>
                    {!check.ok && check.detail && <span>· {check.detail}</span>}
                  </li>
                ))}
              </ul>
            </div>
            <div className="border-line/70 border-t">
              <DataTable
                rows={system.data.queues}
                rowKey={(row) => row.name}
                columns={[
                  { key: 'name', header: 'Queue', render: (row) => row.name },
                  {
                    key: 'workers',
                    header: 'Workers',
                    align: 'right',
                    render: (row) => count(row.workers),
                  },
                  {
                    key: 'waiting',
                    header: 'Waiting',
                    align: 'right',
                    render: (row) => count(row.waiting),
                  },
                  {
                    key: 'active',
                    header: 'Active',
                    align: 'right',
                    render: (row) => count(row.active),
                  },
                  {
                    key: 'delayed',
                    header: 'Delayed',
                    align: 'right',
                    render: (row) => count(row.delayed),
                  },
                  {
                    key: 'failed',
                    header: 'Failed',
                    align: 'right',
                    render: (row) =>
                      row.failed > 0 ? <Badge tone="danger">{count(row.failed)}</Badge> : 0,
                  },
                ]}
              />
            </div>
          </Card>
          <MoreOptions label="Environment and settings" className="mt-5">
            <Card title="Environment and settings">
              <KeyValues
                items={[
                  ['Stack', meta?.appEnv ?? '-'],
                  ['Database', meta?.database ?? '-'],
                  ['Paddle', meta?.billingMode ?? '-'],
                  ['Dashboard', meta?.appUrl ?? '-'],
                  ['API', meta?.apiUrl ?? '-'],
                  ['Sites', `*.${meta?.rootDomain ?? ''}`],
                ]}
              />
              <div className="border-line/70 mt-4 border-t pt-4">
                <KeyValues
                  items={Object.entries(system.data.config).map(([key, value]) => [
                    key,
                    String(value),
                  ])}
                />
              </div>
            </Card>
          </MoreOptions>
        </>
      )}
    </>
  );
}
