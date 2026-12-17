import {
  type ActionKind,
  type AnalyticsBreakdownRow,
  type AnalyticsRange,
  type AnalyticsResponse,
  SOURCE_GROUP_LABELS,
  SOURCE_GROUPS,
  type SourceGroup,
} from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Copy, Download, Sparkles } from 'lucide-react';
import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { HelpTip } from '@/components/common/HelpTip';
import { InlineError } from '@/components/common/InlineError';
import { SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { analyticsQuery, liveVisitorsQuery } from '@/features/analytics/api';
import { useCanAskAi } from '@/features/auth/hooks';
import { VisitsChart } from '@/features/analytics/VisitsChart';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { PANEL_TAB_ROW, panelTabClass } from '@/features/builder/panel-tabs';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { useProject } from '@/features/projects/use-project';
import { cn } from '@/lib/utils';

type Group = 'all' | SourceGroup;
type Metric = 'visits' | 'visitors' | 'pageviews';
/** A breakdown opened on its own (`?view=`). */
type View = 'source' | 'page' | 'country' | 'device' | 'campaign';
const VIEWS: readonly View[] = ['source', 'page', 'country', 'device', 'campaign'];
/** Rows a breakdown shows on the first screen; the rest are one click deeper. */
const TOP_ROWS = 5;

const RANGES: { id: AnalyticsRange; label: string; words: string }[] = [
  { id: 'today', label: 'Today', words: 'today' },
  { id: '7d', label: '7 days', words: 'the last 7 days' },
  { id: '30d', label: '30 days', words: 'the last 30 days' },
  { id: '12m', label: '12 months', words: 'the last 12 months' },
];
const METRICS: { id: Metric; label: string }[] = [
  { id: 'visits', label: 'Visits' },
  { id: 'visitors', label: 'Visitors' },
  { id: 'pageviews', label: 'Page views' },
];
const ACTION_LABELS: Record<ActionKind, string> = {
  lead: 'Leads',
  call: 'Calls',
  order: 'Orders',
  signup: 'Sign-ups',
};

/** One suggestion per tab (the tip on "Ask the AI") and the message it drafts (credits only if the owner sends it). */
const SUGGESTIONS: Record<Group, { line: string; ask: string }> = {
  all: {
    line: 'Put your site’s link on your Google Business Profile and in your social bios, where customers already look.',
    ask: 'Where should I share my site’s link so more customers find it?',
  },
  search: {
    line: 'More people find you on Google when every page has its own title and description.',
    ask: 'Check every page’s search title and description, and improve them for people searching near me.',
  },
  social: {
    line: 'Link to one page, not just the home page, so people land on what the post is about.',
    ask: 'Write three short social posts, each linking to a different page of my site.',
  },
  referral: {
    line: 'Links from local directories and partners bring visits and help on Google.',
    ask: 'Which local directories and sites should link to my business?',
  },
  direct: {
    line: 'Direct visits are people who typed your address or opened a saved link.',
    ask: 'How can I get more past visitors to come back to my site?',
  },
  ads: {
    line: 'These visits came from paid clicks.',
    ask: 'How are my paid visits doing compared with the rest?',
  },
};

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

function change(now: number, before: number): string | null {
  if (before === 0) return null;
  const percent = Math.round(((now - before) / before) * 100);
  return percent === 0 ? 'same as before' : `${percent > 0 ? '↑' : '↓'} ${Math.abs(percent)}%`;
}

/** What one breakdown shows: its title, its rows and how its numbers read. */
interface Breakdown {
  view: View;
  title: string;
  rows: AnalyticsBreakdownRow[];
  unit: string;
  name?: (value: string) => string;
}

function breakdownsOf(result: AnalyticsResponse): Breakdown[] {
  const list: Breakdown[] = [
    {
      view: 'source',
      title:
        result.group === 'social'
          ? 'Social sources'
          : result.group === 'referral'
            ? 'Referring sites'
            : 'Sources',
      rows: result.breakdowns.source,
      unit: 'visits',
    },
    { view: 'page', title: 'Pages', rows: result.breakdowns.page, unit: 'page views' },
    {
      view: 'country',
      title: 'Countries',
      rows: result.breakdowns.country,
      unit: 'visits',
      name: countryName,
    },
    { view: 'device', title: 'Devices', rows: result.breakdowns.device, unit: 'visits' },
  ];
  if (result.breakdowns.campaign.length > 0) {
    list.push({
      view: 'campaign',
      title: 'Campaigns',
      rows: result.breakdowns.campaign,
      unit: 'visits',
    });
  }
  return list;
}

/** The message "Ask the AI" drafts about one breakdown. */
function askAbout(breakdown: Breakdown, result: AnalyticsResponse, rangeWords: string): string {
  const groupName = result.group === 'all' ? '' : ` (${SOURCE_GROUP_LABELS[result.group]})`;
  const rows =
    breakdown.rows
      .map((row) => `${(breakdown.name ?? String)(row.value)} ${row.count}`)
      .join(', ') || 'none yet';
  return `My site's ${breakdown.title.toLowerCase()}${groupName} for ${rangeWords}: ${rows}. What does this tell you, and what should I do next?`;
}

/**
 * Project panel → Analytics (ANALYTICS-SEO-PLAN AS3.3). The first screen holds what an owner acts on: visits over
 * time, what visitors did, where they came from and the top pages. Countries, devices, campaigns, every row of a
 * breakdown and the CSV sit one click deeper (`?view=`), the way Database opens a table.
 */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('analytics')) {
    return <CapabilityOff capability="analytics" />;
  }
  if (!project.publishedAt) {
    return (
      <PanelEmpty
        capability="analytics"
        title="Publish to start counting visitors"
        description="Once your site is live, you’ll see who visits and what they do."
      />
    );
  }
  return <AnalyticsView />;
}

function AnalyticsView() {
  const project = useProject();
  const [searchParams] = useSearchParams();
  const [range, setRange] = useState<AnalyticsRange>('7d');
  const [group, setGroup] = useState<Group>('all');
  const [metric, setMetric] = useState<Metric>('visits');
  const data = useQuery(analyticsQuery(project.id, { range, group }));
  const live = useQuery(liveVisitorsQuery(project.id, project.status === 'PUBLISHED'));
  const prefill = useDraftPrefillStore((state) => state.prefill);
  const host = (project.liveUrl ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const rangeWords = RANGES.find((option) => option.id === range)!.words;
  const ask = (text: string) => prefill(text, project.id);
  const rangePicker = (
    <Segmented label="Range" options={RANGES} value={range} onChange={(value) => setRange(value)} />
  );

  if (data.isError && !data.data) {
    return (
      <InlineError className="m-4" message="Your numbers didn't load. Try again in a moment." />
    );
  }
  const result = data.data;
  const view = VIEWS.find((id) => id === searchParams.get('view'));
  const opened = result && view ? breakdownsOf(result).find((entry) => entry.view === view) : null;

  // One breakdown, opened from the first screen: the way back, every row and a question for the AI.
  if (result && opened) {
    return (
      <div className="@container flex min-w-0 flex-1 flex-col">
        <h1 className="sr-only">Analytics</h1>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pt-4">
          <Link
            to={{ search: '' }}
            className="-ml-0.5 flex w-fit items-center gap-0.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft aria-hidden className="size-4" /> Analytics
          </Link>
          {rangePicker}
        </div>
        <div className={cn('animate-rise', data.isFetching && 'opacity-70 transition-opacity')}>
          <SettingsGroup
            id="analytics-breakdown"
            title={
              result.group === 'all'
                ? opened.title
                : `${opened.title} · ${SOURCE_GROUP_LABELS[result.group]}`
            }
          >
            <BreakdownRows breakdown={opened} />
            <AskRow
              label={`Ask the AI about ${opened.title.toLowerCase()}`}
              onClick={() => ask(askAbout(opened, result, rangeWords))}
            />
          </SettingsGroup>
        </div>
      </div>
    );
  }

  // Nothing at all in this range: one quiet empty state instead of a page of empty cards.
  const nothing =
    !!result &&
    result.group === 'all' &&
    result.totals.pageviews === 0 &&
    result.actions.every((action) => action.count === 0);
  const tabs = (['all', ...SOURCE_GROUPS] as Group[]).filter(
    (id) => id !== 'ads' || (result?.groups.ads ?? 0) > 0 || group === 'ads',
  );

  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      <h1 className="sr-only">Analytics</h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 pb-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
          {host && <span className="truncate font-medium">{host}</span>}
          {project.status === 'PUBLISHED' && (
            <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full',
                  live.data?.now ? 'bg-emerald-500' : 'bg-foreground/25',
                )}
              />
              {live.data?.now
                ? `${live.data.now} ${live.data.now === 1 ? 'person' : 'people'} on the site now`
                : 'Nobody on the site right now'}
            </span>
          )}
        </div>
        {rangePicker}
      </div>

      {!nothing && (
        <div className={PANEL_TAB_ROW} role="tablist" aria-label="Where visits came from">
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={group === id}
              className={panelTabClass(group === id)}
              onClick={() => setGroup(id)}
            >
              {id === 'all' ? 'All' : SOURCE_GROUP_LABELS[id]}
              <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
                {(result?.groups[id] ?? 0).toLocaleString('en')}
              </span>
            </button>
          ))}
        </div>
      )}

      {!result ? (
        <div className="m-5 h-64 animate-pulse rounded-2xl bg-foreground/[0.04] @lg:mx-8" />
      ) : nothing ? (
        <NoVisits
          rangeWords={rangeWords}
          liveUrl={project.liveUrl}
          onAsk={() => ask(SUGGESTIONS.all.ask)}
        />
      ) : (
        <div className={cn('flex flex-col', data.isFetching && 'opacity-70 transition-opacity')}>
          <Overview
            result={result}
            metric={metric}
            onMetric={setMetric}
            rangeWords={rangeWords}
            onAsk={ask}
          />
          <Actions result={result} rangeWords={rangeWords} onAsk={ask} />
          {breakdownsOf(result)
            .filter((entry) => entry.view === 'source' || entry.view === 'page')
            .map((entry) => (
              <SettingsGroup key={entry.view} id={`analytics-${entry.view}`} title={entry.title}>
                <BreakdownRows breakdown={entry} limit={TOP_ROWS} />
                {entry.rows.length > 0 && <DrillRow view={entry.view} label="See all" />}
              </SettingsGroup>
            ))}
          <SettingsGroup id="analytics-more" title="More">
            {breakdownsOf(result)
              .filter((entry) => entry.view !== 'source' && entry.view !== 'page')
              .map((entry) => (
                <DrillRow
                  key={entry.view}
                  view={entry.view}
                  label={entry.title}
                  hint={entry.rows[0] ? (entry.name ?? String)(entry.rows[0].value) : undefined}
                />
              ))}
            <button
              type="button"
              onClick={() => downloadCsv(result, host)}
              className="flex w-full items-center gap-2 px-4 py-3 text-left text-[13px] font-medium transition-colors hover:bg-foreground/[0.03]"
            >
              <Download aria-hidden className="size-3.5 text-muted-foreground" />
              Download visits as CSV
            </button>
          </SettingsGroup>
        </div>
      )}
    </div>
  );
}

function NoVisits({
  rangeWords,
  liveUrl,
  onAsk,
}: {
  rangeWords: string;
  liveUrl: string | null | undefined;
  onAsk: () => void;
}) {
  // YOUR-AI-PLAN YA3.6: the AI chat, or the message field to the owner's own AI.
  const builderChat = useCanAskAi();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!liveUrl) return;
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: nothing to do, the link is on the Publish card too.
    }
  };
  return (
    <PanelEmpty
      capability="analytics"
      title={`No visits in ${rangeWords} yet`}
      description="Share your link where customers already look, like your Google profile and social bios."
      action={
        (liveUrl || builderChat) && (
          <div className="flex flex-wrap justify-center gap-2">
            {liveUrl && (
              <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
                {copied ? (
                  <Check aria-hidden className="size-3.5" />
                ) : (
                  <Copy aria-hidden className="size-3.5" />
                )}
                {copied ? 'Copied' : 'Copy link'}
              </Button>
            )}
            {builderChat && (
              <Button type="button" variant="ghost" size="sm" onClick={onAsk}>
                <Sparkles aria-hidden className="size-3.5" />
                Ask the AI
              </Button>
            )}
          </div>
        )
      }
    />
  );
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(next) => next && onChange(next as T)}
      className="flex shrink-0 rounded-full bg-foreground/[0.05] p-0.5"
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.id}
          value={option.id}
          className="rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-soft"
        >
          {option.label}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
}

function Overview({
  result,
  metric,
  onMetric,
  rangeWords,
  onAsk,
}: {
  result: AnalyticsResponse;
  metric: Metric;
  onMetric: (metric: Metric) => void;
  rangeWords: string;
  onAsk: (text: string) => void;
}) {
  const label = METRICS.find((option) => option.id === metric)!.label;
  const delta = change(result.totals[metric], result.previous[metric]);
  const suggestion = SUGGESTIONS[result.group];
  const empty = result.totals.pageviews === 0;
  return (
    <SettingsGroup id="analytics-overview" title={label}>
      <div className="px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2">
            <span className="text-2xl font-semibold tracking-tight tabular-nums">
              {result.totals[metric].toLocaleString('en')}
            </span>
            {delta && <span className="text-xs text-muted-foreground tabular-nums">{delta}</span>}
            <HelpTip label="these numbers">
              The change is against the same length of time just before. Numbers are close, not
              exact: ad blockers hide some visits, and a household on one connection counts as one
              visitor. Your own visits from the builder aren’t counted.
            </HelpTip>
          </p>
          <Segmented label="Show" options={METRICS} value={metric} onChange={onMetric} />
        </div>
        {empty ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No visits in {rangeWords}.
          </p>
        ) : result.series.length > 1 ? (
          <div className="mt-3">
            <VisitsChart
              label={label}
              points={result.series.map((point) => ({
                bucket: point.bucket,
                value: point[metric],
              }))}
            />
          </div>
        ) : null}
        {result.searchSplit && !empty && (
          <p className="mt-2 text-[13px] text-muted-foreground tabular-nums">
            Search engines {result.searchSplit.search.toLocaleString('en')} · AI assistants{' '}
            {result.searchSplit.ai.toLocaleString('en')}
          </p>
        )}
      </div>
      <AskRow
        label="Ask the AI for ideas"
        tip={suggestion.line}
        onClick={() => onAsk(suggestion.ask)}
      />
    </SettingsGroup>
  );
}

/** A quiet last row in a card that drafts a message for the AI (credits only if the owner sends it). */
function AskRow({ label, tip, onClick }: { label: string; tip?: string; onClick: () => void }) {
  // YOUR-AI-PLAN YA3.6: the AI chat, or the message field to the owner's own AI.
  const builderChat = useCanAskAi();
  if (!builderChat) return null;
  const row = (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 px-4 py-3 text-left text-[13px] text-muted-foreground transition-colors hover:bg-foreground/[0.03] hover:text-foreground"
    >
      <Sparkles aria-hidden className="size-3.5" />
      {label}
    </button>
  );
  if (!tip) return row;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{row}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64 text-pretty">
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}

/** A row that opens one breakdown in full (`?view=`), with its top entry as a hint. */
function DrillRow({ view, label, hint }: { view: View; label: string; hint?: string }) {
  return (
    <Link
      to={{ search: `?view=${view}` }}
      className="flex items-center gap-3 px-4 py-3 text-[13px] transition-colors hover:bg-foreground/[0.03]"
    >
      <span className="font-medium">{label}</span>
      <span className="ml-auto flex min-w-0 items-center gap-1 text-muted-foreground">
        {hint && <span className="truncate">{hint}</span>}
        <ChevronRight aria-hidden className="size-4 shrink-0" />
      </span>
    </Link>
  );
}

function BreakdownRows({ breakdown, limit }: { breakdown: Breakdown; limit?: number }) {
  const { rows, unit, name = String } = breakdown;
  const shown = limit ? rows.slice(0, limit) : rows;
  const max = Math.max(1, ...rows.map((row) => row.count));
  if (shown.length === 0) {
    return <p className="px-4 py-4 text-[13px] text-muted-foreground">Nothing yet.</p>;
  }
  return (
    <ul className="flex flex-col gap-2.5 px-4 py-3.5">
      {shown.map((row) => (
        <li key={row.value} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="min-w-0 truncate" title={name(row.value)}>
              {name(row.value)}
            </span>
            <span
              className="shrink-0 text-muted-foreground tabular-nums"
              aria-label={`${row.count} ${unit}`}
            >
              {row.count.toLocaleString('en')}
            </span>
          </div>
          <span aria-hidden className="h-1 overflow-hidden rounded-full bg-foreground/[0.06]">
            <span
              className="block h-full rounded-full bg-primary/70"
              style={{ width: `${Math.max(2, (row.count / max) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Where an action's visitors came from: "Google 14, Instagram 7". */
const split = (sources: AnalyticsBreakdownRow[]) =>
  sources.map((source) => `${source.value} ${source.count}`).join(', ');

function Actions({
  result,
  rangeWords,
  onAsk,
}: {
  result: AnalyticsResponse;
  rangeWords: string;
  onAsk: (text: string) => void;
}) {
  const shown = result.actions.filter((action) => action.kind !== 'signup' || action.count > 0);
  return (
    <SettingsGroup id="analytics-actions" title="What visitors did">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3.5 @md:grid-cols-4">
        {shown.map((action) => (
          <div key={action.kind} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{ACTION_LABELS[action.kind]}</dt>
            <dd className="text-lg font-semibold tabular-nums">
              {action.count.toLocaleString('en')}
            </dd>
            {/* The top source only; the whole split shows on hover. */}
            {action.sources[0] && (
              <dd className="truncate text-xs text-muted-foreground" title={split(action.sources)}>
                Most from {action.sources[0].value}
              </dd>
            )}
          </div>
        ))}
      </dl>
      <AskRow
        label="Ask the AI how to win more customers"
        onClick={() =>
          onAsk(
            `What visitors did on my site in ${rangeWords}: ${shown
              .map(
                (action) =>
                  `${ACTION_LABELS[action.kind]} ${action.count}${action.sources.length ? ` (${split(action.sources)})` : ''}`,
              )
              .join('; ')}. How can I turn more visits into customers?`,
          )
        }
      />
    </SettingsGroup>
  );
}

function downloadCsv(result: AnalyticsResponse, host: string) {
  const lines = [
    'date,visits,visitors,page views',
    ...result.series.map((row) => `${row.bucket},${row.visits},${row.visitors},${row.pageviews}`),
  ];
  const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${host || 'site'}-visits-${result.from}-to-${result.to}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}
