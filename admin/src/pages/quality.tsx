import type {
  AdminFeatureDemandRow,
  AdminHostRow,
  AdminQualityReport,
  AdminQualityRow,
  AdminQualityRun,
} from '@repo/shared/admin';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { ChatLink } from '@/components/entity-link';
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
  type Tone,
} from '@/components/ui';
import { api } from '@/lib/api';
import { PagedTable } from '@/lib/paged-table';
import { count, dateTime, percent, usdCost } from '@/lib/format';

/** CHAT-BUILDER-PLAN goals: first-try success ≥ 90%, a quick edit's first change < 10 s, a first site < 90 s. */
const FIRST_TRY_TARGET = 0.9;

const seconds = (ms: number | null): string =>
  ms === null ? '-' : ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;

const pair = (p50: number | null, p90: number | null) => (
  <span className="tabular-nums">
    {seconds(p50)} <span className="text-muted">/ {seconds(p90)}</span>
  </span>
);

const rate = (value: number | null) =>
  value === null ? (
    '-'
  ) : (
    <Badge tone={value >= FIRST_TRY_TARGET ? 'ok' : value >= 0.75 ? 'warn' : 'danger'}>
      {percent(value)}
    </Badge>
  );

const qualityColumns = (keyHeader: string): Column<AdminQualityRow>[] => [
  { key: 'key', header: keyHeader, render: (row) => row.key },
  { key: 'runs', header: 'Runs', align: 'right', render: (row) => count(row.runs) },
  { key: 'first', header: 'First try', align: 'right', render: (row) => rate(row.firstTryRate) },
  {
    key: 'outcomes',
    header: 'Partly / failed / cut off',
    align: 'right',
    render: (row) => `${row.partlyDone} / ${row.failed} / ${row.cutOff}`,
  },
  { key: 'corrected', header: 'Corrected', align: 'right', render: (row) => count(row.corrected) },
  {
    key: 'change',
    header: 'First change p50 / p90',
    align: 'right',
    render: (row) => pair(row.firstChangeP50Ms, row.firstChangeP90Ms),
  },
  {
    key: 'step',
    header: 'Model call p50 / p90',
    align: 'right',
    render: (row) => pair(row.stepP50Ms, row.stepP90Ms),
  },
  {
    key: 'ttft',
    header: 'First token p50 / p90',
    align: 'right',
    render: (row) => pair(row.ttftP50Ms, row.ttftP90Ms),
  },
  {
    key: 'cost',
    header: 'Cost per done',
    align: 'right',
    render: (row) => (row.costPerDoneUsd === null ? '-' : usdCost(row.costPerDoneUsd)),
  },
  {
    key: 'calls',
    header: 'Calls per run',
    align: 'right',
    render: (row) => (row.callsPerRun === null ? '-' : row.callsPerRun.toFixed(1)),
  },
];

const hostColumns: Column<AdminHostRow>[] = [
  { key: 'host', header: 'Host', render: (row) => row.host },
  { key: 'model', header: 'Model', render: (row) => row.model },
  { key: 'calls', header: 'Calls', align: 'right', render: (row) => count(row.calls) },
  {
    key: 'ttft',
    header: 'First token p50 / p90',
    align: 'right',
    render: (row) => pair(row.ttftP50Ms, row.ttftP90Ms),
  },
  {
    key: 'step',
    header: 'Call p50 / p90',
    align: 'right',
    render: (row) => pair(row.stepP50Ms, row.stepP90Ms),
  },
  { key: 'cost', header: 'Catalog price', align: 'right', render: (row) => usdCost(row.costUsd) },
  {
    key: 'billed',
    header: 'Billed',
    align: 'right',
    render: (row) =>
      row.billedUsd === null ? (
        '-'
      ) : row.billedUsd > row.costUsd * 1.1 ? (
        <Badge tone="warn">{usdCost(row.billedUsd)}</Badge>
      ) : (
        usdCost(row.billedUsd)
      ),
  },
];

/** APP-INTENT-PLAN AD8: what the owner asked the site to do, and what they got. */
const OUTCOME_TONE: Record<string, Tone> = {
  added: 'ok',
  offered: 'info',
  told: 'warn',
  missed: 'danger',
};
const featureColumns: Column<AdminFeatureDemandRow>[] = [
  { key: 'feature', header: 'Asked for', render: (row) => row.feature.replaceAll('_', ' ') },
  {
    key: 'status',
    header: 'Account could have it',
    render: (row) => row.status.replaceAll('_', ' '),
  },
  {
    key: 'outcome',
    header: 'What happened',
    render: (row) => <Badge tone={OUTCOME_TONE[row.outcome] ?? 'neutral'}>{row.outcome}</Badge>,
  },
  { key: 'runs', header: 'Runs', align: 'right', render: (row) => count(row.runs) },
  { key: 'owners', header: 'Owners', align: 'right', render: (row) => count(row.owners) },
];

const WHY_TONE: Record<AdminQualityRun['why'], Tone> = {
  failed: 'danger',
  cut_off: 'danger',
  partly_done: 'warn',
  corrected: 'warn',
  slowest: 'info',
  priciest: 'info',
};

const runColumns: Column<AdminQualityRun>[] = [
  { key: 'when', header: 'When', render: (row) => dateTime(row.queuedAt) },
  { key: 'email', header: 'Account', render: (row) => row.email },
  { key: 'lane', header: 'Lane', render: (row) => row.lane ?? '-' },
  {
    key: 'why',
    header: 'Why',
    render: (row) => <Badge tone={WHY_TONE[row.why]}>{row.why.replace('_', ' ')}</Badge>,
  },
  { key: 'outcome', header: 'Outcome', render: (row) => row.outcome?.replace('_', ' ') ?? '-' },
  {
    key: 'requests',
    header: 'Requests',
    align: 'right',
    render: (row) => (row.requests > 0 ? count(row.requests) : '-'),
  },
  {
    key: 'time',
    header: 'Time',
    align: 'right',
    render: (row) => (row.seconds === null ? '-' : seconds(row.seconds * 1000)),
  },
  { key: 'cost', header: 'Cost', align: 'right', render: (row) => usdCost(row.costUsd) },
  {
    key: 'chat',
    header: '',
    // Opening the chat is an audited read of the owner's messages (AdminAuditService).
    render: (row) => <ChatLink sessionId={row.sessionId} />,
  },
];

export function QualityPage() {
  const [params, setParams] = useSearchParams();
  const range = { from: params.get('from') ?? undefined, to: params.get('to') ?? undefined };
  const report = useQuery({
    queryKey: ['quality', range],
    queryFn: () => api<AdminQualityReport>('/quality', { query: range }),
    placeholderData: keepPreviousData,
  });
  const setRange = (key: 'from' | 'to', value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const lane = (key: string) => report.data?.byLane.find((row) => row.key === key);

  return (
    <>
      <PageHeader
        title="AI quality"
        subtitle="Did the agent do what owners asked, first time, fast and cheaply? Runs from the last 7 days by default."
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label="First-try success"
              value={percent(report.data.totals.firstTryRate)}
              hint={`Target 90% · ${count(report.data.totals.changeRuns)} change requests`}
            />
            <Stat
              label="Quick edit, first change"
              value={seconds(lane('quick')?.firstChangeP50Ms ?? null)}
              hint={`p50 · target under 10s · p90 ${seconds(lane('quick')?.firstChangeP90Ms ?? null)}`}
            />
            <Stat
              label="Build, first change"
              value={seconds(lane('build')?.firstChangeP50Ms ?? null)}
              hint={`p50 · first site target under 90s · p90 ${seconds(lane('build')?.firstChangeP90Ms ?? null)}`}
            />
            <Stat
              label="Cost per finished job"
              value={
                report.data.totals.costPerDoneUsd === null
                  ? '-'
                  : usdCost(report.data.totals.costPerDoneUsd)
              }
              hint={`${count(report.data.totals.done)} done · ${count(report.data.totals.corrected)} corrected`}
            />
          </div>
          <Card
            title="Runs to review: failed, cut off, partly done or corrected"
            padded={false}
            className="mt-3"
          >
            <PagedTable
              rows={report.data.review}
              rowKey={(row) => row.id}
              empty="Nothing to review in this period."
              columns={runColumns}
            />
          </Card>
          <MoreOptions label="More numbers, charts and lanes" className="mt-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <Stat
                label="Model calls per first build"
                value={
                  report.data.firstBuildCalls === null
                    ? '-'
                    : report.data.firstBuildCalls.toFixed(1)
                }
                hint={`Target 4 or fewer · ${count(report.data.firstBuilds)} first builds`}
              />
              <Stat
                label="Edits that failed"
                value={
                  report.data.edits.calls === 0
                    ? '-'
                    : percent(report.data.edits.failed / report.data.edits.calls)
                }
                hint={`${count(report.data.edits.calls)} edits${report.data.edits.byCode
                  .slice(0, 3)
                  .map(
                    (row) =>
                      ` · ${row.code.toLowerCase().replaceAll('_', ' ')} ${count(row.calls)}`,
                  )
                  .join('')}`}
              />
              <Stat
                label="Writes refused"
                value={
                  report.data.writes.calls === 0
                    ? '-'
                    : percent(report.data.writes.failed / report.data.writes.calls)
                }
                hint={`${count(report.data.writes.calls)} writes · target under 25%${report.data.writes.byCode
                  .slice(0, 2)
                  .map(
                    (row) =>
                      ` · ${row.code.toLowerCase().replaceAll('_', ' ')} ${count(row.calls)}`,
                  )
                  .join('')}`}
              />
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <BarChart
                title="First-try success per day"
                data={report.data.byDay.map((row) => ({
                  label: row.key.slice(5),
                  value: row.firstTryRate ?? 0,
                }))}
                format={percent}
                headline={report.data.totals.firstTryRate}
              />
              <BarChart
                title="Model call p90 per day (seconds)"
                data={report.data.byDay.map((row) => ({
                  label: row.key.slice(5),
                  value: (row.stepP90Ms ?? 0) / 1000,
                }))}
                format={(value) => `${value.toFixed(1)}s`}
                headline={
                  report.data.totals.stepP90Ms === null ? null : report.data.totals.stepP90Ms / 1000
                }
              />
            </div>
            <Card title="By lane" padded={false} className="mt-3">
              <PagedTable
                rows={report.data.byLane}
                rowKey={(row) => row.key}
                empty="No runs in this period."
                columns={qualityColumns('Lane')}
              />
            </Card>
          </MoreOptions>
          <MoreOptions
            label="Breakdowns: features asked for, hosts, slowest and priciest runs, by day"
            className="mt-3"
          >
            <Card
              title="Features asked for: a store, bookings… (told and missed are owners who didn't get it)"
              padded={false}
              className="mt-3"
            >
              <PagedTable
                rows={report.data.features}
                rowKey={(row) => `${row.feature}-${row.status}-${row.outcome}`}
                empty="Nobody asked for a store, bookings or the like in this period."
                columns={featureColumns}
              />
            </Card>
            <Card
              title="Hosts: who served the model calls (the billed column flags hosts charging over 10% above our catalog price)"
              padded={false}
              className="mt-3"
            >
              <PagedTable
                rows={report.data.hosts}
                rowKey={(row) => `${row.host}-${row.model}`}
                empty="No timed calls yet: they're recorded from the T7.1 release on."
                columns={hostColumns}
              />
            </Card>
            <Card title="Slowest and priciest runs" padded={false} className="mt-3">
              <p className="px-5 pt-1 pb-2 text-[0.8125rem] font-semibold text-muted">Slowest</p>
              <PagedTable
                rows={report.data.slowest}
                rowKey={(row) => row.id}
                columns={runColumns}
              />
              <p className="border-line/70 border-t px-5 pt-3 pb-2 text-[0.8125rem] font-semibold text-muted">
                Priciest
              </p>
              <PagedTable
                rows={report.data.priciest}
                rowKey={(row) => row.id}
                columns={runColumns}
              />
            </Card>
            <Card title="By day" padded={false} className="mt-3">
              <PagedTable
                rows={report.data.byDay}
                rowKey={(row) => row.key}
                columns={qualityColumns('Day')}
              />
            </Card>
          </MoreOptions>
        </>
      )}
    </>
  );
}
