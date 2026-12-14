import type { AccountProduct } from '@repo/shared';
import type { AdminTokenTotals, AdminUsageReport } from '@repo/shared/admin';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { EntityLink } from '@/components/entity-link';
import { BarChart } from '@/components/bar-chart';
import { MoreOptions } from '@/components/more-options';
import {
  Badge,
  Card,
  type Column,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Spinner,
  Stat,
} from '@/components/ui';
import { api } from '@/lib/api';
import { PagedTable } from '@/lib/paged-table';
import { count, credits, percent, usd, usdCost } from '@/lib/format';

/** Share of a credit's net revenue that AI cost may take before an action is flagged (as `ops:credits-report`). */
const COST_SHARE_LIMIT = 0.35;

const totalsColumns: Column<AdminTokenTotals>[] = [
  { key: 'calls', header: 'Calls', align: 'right', render: (row) => count(row.calls) },
  { key: 'in', header: 'Input', align: 'right', render: (row) => count(row.inputTokens) },
  { key: 'cached', header: 'Cached', align: 'right', render: (row) => count(row.cachedTokens) },
  { key: 'out', header: 'Output', align: 'right', render: (row) => count(row.outputTokens) },
  { key: 'cost', header: 'Cost', align: 'right', render: (row) => usdCost(row.costUsd) },
];

/**
 * One product's AI calls (you, 2026-12-14: each product's numbers on its own pages). OrngPages' adds the agent runs
 * and what their credits earned; another product's has only its model calls.
 */
export function UsagePage({ product = 'pages' }: { product?: AccountProduct }) {
  const [params, setParams] = useSearchParams();
  const range = { from: params.get('from') ?? undefined, to: params.get('to') ?? undefined };
  const builder = product === 'pages';
  const report = useQuery({
    queryKey: ['usage', product, range],
    queryFn: () => api<AdminUsageReport>('/usage', { query: { ...range, product } }),
    placeholderData: keepPreviousData,
  });
  const setRange = (key: 'from' | 'to', value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="AI usage"
        subtitle={
          builder
            ? 'Every model call (ai_usages) and agent run, with what the credits earned.'
            : 'Every model call (ai_usages) these accounts made.'
        }
        actions={
          <div className="flex gap-2">
            <Field label="From">
              <Input
                type="date"
                value={report.data?.from ?? range.from ?? ''}
                onChange={(event) => setRange('from', event.target.value)}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={report.data?.to ?? range.to ?? ''}
                onChange={(event) => setRange('to', event.target.value)}
              />
            </Field>
          </div>
        }
      />
      {report.isPending ? (
        <Spinner />
      ) : report.isError ? (
        <ErrorBox error={report.error} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Model calls" value={count(report.data.totals.calls)} />
            <Stat
              label="Input tokens"
              value={count(report.data.totals.inputTokens)}
              hint={`${count(report.data.totals.cachedTokens)} cached`}
            />
            <Stat label="Output tokens" value={count(report.data.totals.outputTokens)} />
            <Stat label="AI cost" value={usdCost(report.data.totals.costUsd)} />
            <Stat
              label="Free-plan accounts' cost"
              value={usdCost(report.data.freePlanCostUsd)}
              hint="What influencer/partner plans cost us"
            />
          </div>
          <div className="mt-3">
            <BarChart
              title="AI cost per day"
              data={report.data.byDay.map((row) => ({
                label: row.day.slice(5),
                value: row.costUsd,
              }))}
              format={usdCost}
            />
          </div>

          {builder && (
            <Card
              title={`Cost vs credit revenue (net ${usd(report.data.netPerCreditUsd)} a credit)`}
              padded={false}
              className="mt-3"
            >
              <PagedTable
                rows={report.data.credits}
                rowKey={(row) => `${row.action}-${row.plan}`}
                empty="No priced runs in this period."
                columns={[
                  { key: 'action', header: 'Action', render: (row) => row.action },
                  { key: 'plan', header: 'Plan', render: (row) => row.plan },
                  { key: 'runs', header: 'Runs', align: 'right', render: (row) => count(row.runs) },
                  {
                    key: 'charged',
                    header: 'Charged',
                    align: 'right',
                    render: (row) => count(row.charged),
                  },
                  {
                    key: 'credits',
                    header: 'Credits',
                    align: 'right',
                    render: (row) => credits(row.creditsMicros),
                  },
                  {
                    key: 'overflow',
                    header: 'Not covered',
                    align: 'right',
                    render: (row) => (row.overflowMicros > 0 ? credits(row.overflowMicros) : '-'),
                  },
                  {
                    key: 'cost',
                    header: 'AI cost',
                    align: 'right',
                    render: (row) => usdCost(row.costUsd),
                  },
                  {
                    key: 'revenue',
                    header: 'Revenue',
                    align: 'right',
                    render: (row) => usdCost(row.revenueUsd),
                  },
                  {
                    key: 'share',
                    header: 'Cost share',
                    align: 'right',
                    render: (row) =>
                      row.costShare !== null && row.costShare > COST_SHARE_LIMIT ? (
                        <Badge tone="danger">{percent(row.costShare)}</Badge>
                      ) : (
                        percent(row.costShare)
                      ),
                  },
                  {
                    key: 'ceiling',
                    header: 'Near ceiling',
                    align: 'right',
                    render: (row) =>
                      row.nearCeiling > 0 ? (
                        <Link className="text-warn underline" to="/runs?nearCeiling=true">
                          {row.nearCeiling}
                        </Link>
                      ) : (
                        0
                      ),
                  },
                ]}
              />
            </Card>
          )}

          <MoreOptions
            label={
              builder
                ? 'Tokens and breakdowns: models, prices billed, purposes, lanes, top accounts'
                : 'Tokens and breakdowns: models, prices billed, purposes, top accounts'
            }
            className="mt-5"
          >
            <BarChart
              title="Tokens per day (input + output)"
              data={report.data.byDay.map((row) => ({
                label: row.day.slice(5),
                value: row.inputTokens + row.outputTokens,
              }))}
              format={count}
            />
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <Card
                title="Model calls by model and by purpose"
                padded={false}
                className="lg:col-span-2"
              >
                <PagedTable
                  rows={report.data.byModel}
                  rowKey={(row) => row.model}
                  columns={[
                    { key: 'model', header: 'Model', render: (row) => row.model },
                    ...totalsColumns,
                  ]}
                />
                <div className="border-line/70 border-t">
                  <PagedTable
                    rows={report.data.byPurpose}
                    rowKey={(row) => row.purpose}
                    columns={[
                      { key: 'purpose', header: 'Purpose', render: (row) => row.purpose },
                      ...totalsColumns,
                    ]}
                  />
                </div>
              </Card>
              <Card title="Billed vs our price list" padded={false}>
                <PagedTable
                  rows={report.data.priceDrift}
                  rowKey={(row) => `${row.model}@${row.host}`}
                  empty="No calls with a billed cost yet."
                  columns={[
                    {
                      key: 'model',
                      header: 'Model @ host',
                      render: (row) => `${row.model} @ ${row.host}`,
                    },
                    {
                      key: 'calls',
                      header: 'Calls',
                      align: 'right',
                      render: (row) => count(row.calls),
                    },
                    {
                      key: 'billed',
                      header: 'Billed',
                      align: 'right',
                      render: (row) => usdCost(row.billedUsd),
                    },
                    {
                      key: 'estimated',
                      header: 'Our estimate',
                      align: 'right',
                      render: (row) => usdCost(row.estimatedUsd),
                    },
                    {
                      key: 'ratio',
                      header: 'Billed ÷ estimate',
                      align: 'right',
                      render: (row) => {
                        const ratio = row.estimatedUsd > 0 ? row.billedUsd / row.estimatedUsd : 0;
                        const off = Math.abs(ratio - 1) > 0.1;
                        return (
                          <span className={off ? 'text-danger font-semibold' : undefined}>
                            ×{ratio.toFixed(2)}
                          </span>
                        );
                      },
                    },
                  ]}
                />
              </Card>
              {builder && (
                <Card title="Agent runs by lane" padded={false}>
                  <PagedTable
                    rows={report.data.byLane}
                    rowKey={(row) => row.lane}
                    columns={[
                      { key: 'lane', header: 'Lane', render: (row) => row.lane },
                      {
                        key: 'runs',
                        header: 'Runs',
                        align: 'right',
                        render: (row) => count(row.runs),
                      },
                      {
                        key: 'credits',
                        header: 'Credits charged',
                        align: 'right',
                        render: (row) => credits(row.creditsMicros),
                      },
                      {
                        key: 'cost',
                        header: 'AI cost',
                        align: 'right',
                        render: (row) => usdCost(row.costUsd),
                      },
                    ]}
                  />
                </Card>
              )}
              <Card title="Top accounts by cost" padded={false}>
                <PagedTable
                  rows={report.data.topUsers}
                  rowKey={(row) => row.userId}
                  columns={[
                    {
                      key: 'email',
                      header: 'Account',
                      render: (row) => (
                        <EntityLink kind="user" id={row.userId} className="hover:underline">
                          {row.email}
                        </EntityLink>
                      ),
                    },
                    ...totalsColumns,
                  ]}
                />
              </Card>
            </div>
          </MoreOptions>
        </>
      )}
    </>
  );
}
