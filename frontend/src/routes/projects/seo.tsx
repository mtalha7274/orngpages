import {
  type SeoFinding,
  type SeoImpact,
  type SeoPageInfo,
  type SeoReviewResponse,
  VERIFICATION_META_NAMES,
  type VerificationSite,
} from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { AnimatedRow } from '@/components/common/AnimatedRow';
import { CopyButton } from '@/components/common/CopyButton';
import { HelpTip } from '@/components/common/HelpTip';
import { InlineError } from '@/components/common/InlineError';
import { SETTING_FIELD, SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { Switch } from '@/features/app/ProductSheet';
import { useCanAskAi } from '@/features/auth/hooks';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { useProject } from '@/features/projects/use-project';
import {
  addRedirect,
  removeRedirect,
  seoKeys,
  seoReviewQuery,
  updateSearchSettings,
  updateSeoPage,
} from '@/features/seo/api';
import { usePresenceList } from '@/hooks/use-presence-list';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

const IMPACT: Record<SeoImpact, { label: string; className: string }> = {
  high: { label: 'High impact', className: 'text-red-600 dark:text-red-400' },
  medium: { label: 'Medium impact', className: 'text-amber-600 dark:text-amber-400' },
  low: { label: 'Low impact', className: 'text-muted-foreground' },
};

const VERIFICATION_LABELS: Record<VerificationSite, string> = {
  google: 'Google',
  bing: 'Bing',
  pinterest: 'Pinterest',
  facebook: 'Facebook',
  yandex: 'Yandex',
};

const errorMessage = (error: unknown) =>
  isApiError(error) ? error.message : "That didn't save. Try again.";

const pageLabel = (path: string) => (path === '/' ? 'Home page' : path);

/** Lines between a list's rows, inset like SettingsGroup's. */
const ROW_LINES =
  '[&>li+li]:relative [&>li+li]:before:absolute [&>li+li]:before:inset-x-4 [&>li+li]:before:top-0 [&>li+li]:before:h-px [&>li+li]:before:bg-foreground/[0.07]';

/** One screen of the page: the overview, or one thing opened from it (the way the Database opens a table). */
type View =
  | { kind: 'pages' }
  | { kind: 'page'; path: string }
  | { kind: 'redirects' }
  | { kind: 'verification' }
  | { kind: 'maps' }
  | { kind: 'visits' };

type Open = (view: View) => void;

/** Project panel → SEO & AI search (ANALYTICS-SEO-PLAN AS4.3). */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('seo')) {
    return <CapabilityOff capability="seo" />;
  }
  return <SeoView />;
}

function SeoView() {
  const project = useProject();
  const review = useQuery(seoReviewQuery(project.id));
  // Screens opened from the overview, newest last; Back pops one.
  const [stack, setStack] = useState<View[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const view = stack.at(-1);

  if (review.isError && !review.data) {
    return <InlineError className="m-4" message="The check didn't load. Try again in a moment." />;
  }
  if (!review.data) {
    return <div className="m-4 h-64 animate-pulse rounded-xl bg-foreground/[0.04]" />;
  }
  const data = review.data;
  // A new screen starts at its top, wherever the last one was scrolled to.
  const go = (change: (previous: View[]) => View[]) => {
    let scroller = root.current?.parentElement ?? null;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    scroller?.scrollTo({ top: 0 });
    setStack(change);
  };
  const open: Open = (next) => go((previous) => [...previous, next]);
  const back = () => go((previous) => previous.slice(0, -1));
  const backLabel = stack.length > 1 ? 'Pages' : 'SEO & AI search';

  return (
    <div ref={root} className="@container flex min-w-0 flex-col">
      {view ? (
        <div key={stack.length} className="flex animate-rise flex-col">
          <DetailView view={view} data={data} back={back} backLabel={backLabel} open={open} />
        </div>
      ) : (
        <Overview
          data={data}
          fetching={review.isFetching}
          onRefresh={() => void review.refetch()}
          open={open}
        />
      )}
    </div>
  );
}

function DetailView({
  view,
  data,
  back,
  backLabel,
  open,
}: {
  view: View;
  data: SeoReviewResponse;
  back: () => void;
  backLabel: string;
  open: Open;
}) {
  const header = (title: string, help?: string, actions?: ReactNode) => (
    <PageHeader
      back={<BackButton label={backLabel} onClick={back} />}
      title={title}
      help={help}
      actions={actions}
    />
  );
  switch (view.kind) {
    case 'pages':
      return (
        <>
          {header(
            'Pages',
            'The pages Google can list. Open one to change its title and description.',
          )}
          <PagesList data={data} open={open} />
        </>
      );
    case 'page': {
      const page = data.pages.find((entry) => entry.path === view.path);
      return (
        <>
          {header(pageLabel(view.path))}
          {page ? (
            <PageDetail key={page.path} page={page} url={data.liveUrl} onDone={back} />
          ) : (
            <p className="px-9 text-[13px] text-muted-foreground @lg:px-12">
              This page isn&apos;t in your site anymore.
            </p>
          )}
        </>
      );
    }
    case 'redirects':
      return <Redirects data={data} header={header} />;
    case 'verification':
      return (
        <>
          {header(
            'Verification tags',
            'A search engine or site asked you to add a tag to prove you own this site? Paste the whole tag or just its code.',
          )}
          <VerificationFields data={data} />
        </>
      );
    case 'maps':
      return data.mapsLink ? (
        <>
          {header(
            'Google Maps',
            'Google decides who shows on Maps. A complete profile with recent reviews helps most.',
          )}
          <GoogleMaps link={data.mapsLink} />
        </>
      ) : null;
    default:
      return (
        <>
          {header(
            'Google and AI visits',
            'Pages each one fetched in the last 30 days (at least this many).',
          )}
          <Crawlers crawlers={data.crawlers} />
        </>
      );
  }
}

/** The page's title with an optional question mark, a line under it, and its controls on the right. */
function PageHeader({
  back,
  title,
  help,
  subtitle,
  actions,
}: {
  back?: ReactNode;
  title: string;
  help?: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 px-9 pt-5 @lg:px-12">
      <div className="flex min-w-0 flex-col gap-1">
        {back}
        <div className="flex min-w-0 items-center gap-1.5">
          <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
          {help && <HelpTip label={title}>{help}</HelpTip>}
        </div>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-ml-1 flex w-fit items-center gap-0.5 rounded-md text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <ChevronLeft aria-hidden className="size-4" /> {label}
    </button>
  );
}

/** A row that opens a screen: its label, a short value and a chevron. */
function NavRow({
  label,
  value,
  onClick,
}: {
  label: string;
  value?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors outline-none hover:bg-foreground/[0.025] focus-visible:bg-foreground/[0.04]"
    >
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{label}</span>
      {value !== undefined && (
        <span className="max-w-[55%] truncate text-[13px] text-muted-foreground">{value}</span>
      )}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/70" />
    </button>
  );
}

function Overview({
  data,
  fetching,
  onRefresh,
  open,
}: {
  data: SeoReviewResponse;
  fetching: boolean;
  onRefresh: () => void;
  open: Open;
}) {
  const project = useProject();
  const prefill = useDraftPrefillStore((state) => state.prefill);
  // MCP-FIRST-PLAN MF1: the "with AI" fixes need the AI chat.
  // YOUR-AI-PLAN YA3.6: the AI chat, or the message field to the owner's own AI.
  const builderChat = useCanAskAi();
  const settings = useSettingsMutation();
  // The check is quick; spin for at least a second so pressing it visibly does something.
  const [pressed, setPressed] = useState(false);
  const spinning = fetching || pressed;
  const checked = new Date(data.checkedAt).toLocaleTimeString('en', {
    hour: 'numeric',
    minute: '2-digit',
  });
  // Every fix the AI can make, as one message (the owner still reviews and sends it).
  const aiFixes = data.findings.flatMap((finding) =>
    finding.fix?.kind === 'ai' ? [finding.fix.message] : [],
  );
  const searchable = data.pages.filter((page) => page.inSearch);
  const home = searchable.find((page) => page.path === '/') ?? searchable[0];
  const live = data.published ? ' Your live site changes within a minute.' : '';
  const verified = (Object.keys(VERIFICATION_META_NAMES) as VerificationSite[]).filter(
    (site) => data.search.verification[site],
  );
  const visits = data.crawlers.reduce((sum, crawler) => sum + crawler.fetches, 0);
  const count = data.findings.length;

  const refresh = () => {
    setPressed(true);
    setTimeout(() => setPressed(false), 1000);
    onRefresh();
  };

  return (
    <>
      <PageHeader
        title="SEO & AI search"
        subtitle={
          count === 0
            ? 'Set up the way Google likes'
            : `${count} ${count === 1 ? 'thing' : 'things'} to fix`
        }
        actions={
          <>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={spinning ? 'Checking' : 'Check again'}
                    disabled={spinning}
                    onClick={refresh}
                  >
                    <RefreshCw aria-hidden className={cn('size-3.5', spinning && 'animate-spin')} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Check again (last checked {checked})</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            {builderChat && aiFixes.length > 1 && (
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  prefill(
                    `Fix these for Google:\n${aiFixes.map((message) => `- ${message}`).join('\n')}`,
                    project.id,
                  )
                }
              >
                <Sparkles aria-hidden className="size-3.5" />
                Fix all with AI
              </Button>
            )}
          </>
        }
      />

      <Checklist data={data} />

      {home && (
        <SettingsGroup id="seo-preview" title="How you look on Google">
          <div className="flex flex-col items-start gap-3 p-4">
            <GoogleResult
              url={data.liveUrl ?? project.liveUrl}
              path={home.path}
              title={home.title}
              description={home.description}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open({ kind: 'page', path: home.path })}
            >
              Edit
            </Button>
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup id="search-settings" title="Search settings">
        <SettingRow
          label="Show in search engines"
          layout="beside"
          description={`When this is off, every page asks Google and the others not to list it.${live}`}
        >
          <Switch
            label="Show in search engines"
            checked={!data.search.hidden}
            disabled={settings.isPending}
            onChange={(on) => settings.mutate({ hidden: !on })}
          />
        </SettingRow>
        <SettingRow
          label="Don’t let AI companies train on my site"
          layout="beside"
          description={`Blocks the crawlers that collect pages to train AI models. ChatGPT, Claude and Perplexity can still find you and link to you, and Google’s AI Overviews use its normal search crawler, so you stay in those.${live}`}
        >
          <Switch
            label="Don’t let AI companies train on my site"
            checked={data.search.blockAiTraining}
            disabled={settings.isPending}
            onChange={(on) => settings.mutate({ blockAiTraining: on })}
          />
        </SettingRow>
        <NavRow label="Pages" value={searchable.length} onClick={() => open({ kind: 'pages' })} />
        <NavRow
          label="Redirects"
          value={data.redirects.length || 'None'}
          onClick={() => open({ kind: 'redirects' })}
        />
        <NavRow
          label="Verification tags"
          value={
            verified.length ? verified.map((site) => VERIFICATION_LABELS[site]).join(', ') : 'None'
          }
          onClick={() => open({ kind: 'verification' })}
        />
      </SettingsGroup>

      {(data.mapsLink || data.crawlers.length > 0) && (
        <SettingsGroup id="get-found" title="Get found">
          {data.mapsLink && <NavRow label="Google Maps" onClick={() => open({ kind: 'maps' })} />}
          {data.crawlers.length > 0 && (
            <NavRow
              label="Google and AI visits"
              value={`${visits.toLocaleString('en')} ${visits === 1 ? 'page' : 'pages'} read`}
              onClick={() => open({ kind: 'visits' })}
            />
          )}
        </SettingsGroup>
      )}
    </>
  );
}

/** How a page looks as a Google result. Always light, like Google for most people, whatever the dashboard's theme. */
function GoogleResult({
  url,
  path,
  title,
  description,
}: {
  url: string | null;
  path: string;
  title: string;
  description: string | null;
}) {
  const host = (url ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const crumbs = path === '/' ? '' : path.split('/').filter(Boolean).join(' › ');
  return (
    <div className="flex w-full max-w-xl flex-col gap-0.5 rounded-lg border border-black/10 bg-white px-3.5 py-3 shadow-soft">
      <p className="truncate text-xs text-[#4d5156]">
        {host || 'your-site'}
        {crumbs && ` › ${crumbs}`}
      </p>
      <p className="truncate text-[17px] leading-snug text-[#1a0dab]">{title || 'Untitled'}</p>
      <p className="line-clamp-2 text-[13px] text-[#4d5156]">
        {description || 'No description yet, so Google picks some text from the page.'}
      </p>
    </div>
  );
}

function Checklist({ data }: { data: SeoReviewResponse }) {
  const findings = usePresenceList(data.findings, (finding) => finding.id);
  return (
    <SettingsGroup id="seo-checklist" title="What to fix">
      {findings.length > 0 && (
        <ul className={ROW_LINES}>
          {findings.map((entry) => (
            <FindingRow key={entry.key} finding={entry.item} data={data} leaving={entry.leaving} />
          ))}
        </ul>
      )}
      {data.findings.length === 0 && (
        <p className="flex animate-rise items-center gap-2 px-4 py-3 text-[13px] text-muted-foreground">
          <CircleCheck aria-hidden className="size-4 text-emerald-600" />
          Nothing to fix.
        </p>
      )}
    </SettingsGroup>
  );
}

function FindingRow({
  finding,
  data,
  leaving,
}: {
  finding: SeoFinding;
  data: SeoReviewResponse;
  leaving: boolean;
}) {
  const project = useProject();
  const prefill = useDraftPrefillStore((state) => state.prefill);
  // YOUR-AI-PLAN YA3.6: the AI chat, or the message field to the owner's own AI.
  const builderChat = useCanAskAi();
  const settings = useSettingsMutation();
  const [redirecting, setRedirecting] = useState(false);
  const impact = IMPACT[finding.impact];
  const fix = finding.fix;
  return (
    <AnimatedRow leaving={leaving} className="flex flex-col gap-2 px-4 py-2.5">
      <div className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-2">
        <CircleAlert aria-hidden className={cn('size-4 shrink-0', impact.className)} />
        <p className="min-w-0 flex-1 text-[13px] font-medium">
          {finding.title}
          <span className="sr-only">. {impact.label}.</span>
          <HelpTip label={finding.title} className="ml-1.5 align-[-3px]">
            {/* One block: the tooltip lays its children out in a row. */}
            <span>
              <span className="font-semibold">{impact.label}.</span> {finding.detail}
            </span>
          </HelpTip>
        </p>
        {builderChat && fix?.kind === 'ai' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              prefill(fix.message, project.id, [
                {
                  type: 'check',
                  label: finding.title.slice(0, 200),
                  detail: finding.detail.slice(0, 1_000),
                },
              ])
            }
          >
            Fix with AI
          </Button>
        )}
        {fix?.kind === 'show-in-search' && (
          <Button
            type="button"
            size="sm"
            disabled={settings.isPending}
            onClick={() => settings.mutate({ hidden: false })}
          >
            Show in search
          </Button>
        )}
        {fix?.kind === 'redirect' && !redirecting && (
          <Button type="button" variant="outline" size="sm" onClick={() => setRedirecting(true)}>
            Redirect to…
          </Button>
        )}
      </div>
      {fix?.kind === 'redirect' && redirecting && (
        <RedirectForm data={data} fromPath={fix.fromPath} onDone={() => setRedirecting(false)} />
      )}
    </AnimatedRow>
  );
}

function PagesList({ data, open }: { data: SeoReviewResponse; open: Open }) {
  const pages = data.pages.filter((page) => page.inSearch);
  return (
    <SettingsGroup id="seo-pages" title="In search">
      {pages.length === 0 && (
        <p className="px-4 py-3 text-[13px] text-muted-foreground">No pages in search yet.</p>
      )}
      {pages.map((page) => (
        <NavRow
          key={page.path}
          label={pageLabel(page.path)}
          value={page.title}
          onClick={() => open({ kind: 'page', path: page.path })}
        />
      ))}
    </SettingsGroup>
  );
}

/** One page's search title and description, with its Google result updating as the owner types. */
function PageDetail({
  page,
  url,
  onDone,
}: {
  page: SeoPageInfo;
  url: string | null;
  onDone: () => void;
}) {
  const project = useProject();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(page.title);
  const [description, setDescription] = useState(page.description ?? '');
  const save = useMutation({
    mutationFn: () =>
      updateSeoPage(project.id, {
        path: page.path,
        title: title.trim(),
        description: description.trim() || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: seoKeys.review(project.id) });
      toast('Saved. Publish to show it on Google.');
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim()) save.mutate();
  };
  const changed = title !== page.title || description !== (page.description ?? '');
  const titleId = `seo-title-${page.path}`;
  const descriptionId = `seo-description-${page.path}`;
  return (
    <>
      <SettingsGroup id="seo-page-preview" title="On Google">
        <div className="p-4">
          <GoogleResult
            url={url ?? project.liveUrl}
            path={page.path}
            title={title.trim()}
            description={description.trim() || null}
          />
        </div>
      </SettingsGroup>
      <SettingsGroup id="seo-page-form" title="Search title and description">
        <form onSubmit={submit} className="flex flex-col gap-3 p-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={titleId} className="flex justify-between text-xs font-medium">
              Title
              <Counter length={title.length} max={60} />
            </label>
            <Input
              id={titleId}
              value={title}
              maxLength={120}
              className={SETTING_FIELD}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={descriptionId} className="flex justify-between text-xs font-medium">
              Description
              <Counter length={description.length} max={155} />
            </label>
            <Textarea
              id={descriptionId}
              value={description}
              maxLength={300}
              rows={3}
              className={SETTING_FIELD}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={save.isPending || !title.trim() || !changed}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onDone}>
              Cancel
            </Button>
          </div>
        </form>
      </SettingsGroup>
    </>
  );
}

function Counter({ length, max }: { length: number; max: number }) {
  return (
    <span
      className={cn(
        'font-normal tabular-nums',
        length > max ? 'text-amber-600' : 'text-muted-foreground',
      )}
    >
      {length}/{max}
    </span>
  );
}

function Crawlers({ crawlers }: { crawlers: SeoReviewResponse['crawlers'] }) {
  return (
    <SettingsGroup id="seo-crawlers" title="Last 30 days">
      {crawlers.map((crawler) => (
        <div key={crawler.name} className="flex items-center justify-between px-4 py-3 text-[13px]">
          <span className="font-medium">{crawler.name}</span>
          <span className="text-muted-foreground tabular-nums">
            {crawler.fetches.toLocaleString('en')}
          </span>
        </div>
      ))}
    </SettingsGroup>
  );
}

function useSettingsMutation() {
  const project = useProject();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof updateSearchSettings>[1]) =>
      updateSearchSettings(project.id, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: seoKeys.review(project.id) }),
    onError: (error) => toast.error(errorMessage(error)),
  });
}

function VerificationFields({ data }: { data: SeoReviewResponse }) {
  const settings = useSettingsMutation();
  const [drafts, setDrafts] = useState<Partial<Record<VerificationSite, string>>>({});
  const sites = Object.keys(VERIFICATION_META_NAMES) as VerificationSite[];
  return (
    <SettingsGroup id="verification" title="Tags">
      {sites.map((site) => {
        const saved = data.search.verification[site] ?? '';
        const draft = drafts[site] ?? saved;
        const id = `verify-${site}`;
        return (
          <form
            key={site}
            className="flex items-center gap-3 px-4 py-2.5"
            onSubmit={(event) => {
              event.preventDefault();
              settings.mutate(
                { verification: { [site]: draft.trim() || null } },
                { onSuccess: () => setDrafts((previous) => ({ ...previous, [site]: undefined })) },
              );
            }}
          >
            <label htmlFor={id} className="w-20 shrink-0 text-[13px] font-medium">
              {VERIFICATION_LABELS[site]}
            </label>
            <Input
              id={id}
              value={draft}
              placeholder="Paste the tag"
              className={cn('h-8 text-[13px]', SETTING_FIELD)}
              onChange={(event) =>
                setDrafts((previous) => ({ ...previous, [site]: event.target.value }))
              }
            />
            {draft !== saved && (
              <Button type="submit" size="sm" disabled={settings.isPending}>
                Save
              </Button>
            )}
          </form>
        );
      })}
    </SettingsGroup>
  );
}

/** Why a redirect exists, in a few words. */
function redirectReason(value: string): string {
  return value === 'rename'
    ? 'page renamed'
    : value === 'slug'
      ? 'link changed'
      : value === 'import'
        ? 'old site'
        : 'you';
}

function Redirects({
  data,
  header,
}: {
  data: SeoReviewResponse;
  header: (title: string, help?: string, actions?: ReactNode) => ReactNode;
}) {
  const project = useProject();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (fromPath: string) => removeRedirect(project.id, fromPath),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: seoKeys.review(project.id) }),
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      {header(
        'Redirects',
        'Old addresses that send visitors (and Google) to the right page. Renamed pages get one by themselves.',
        !adding && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            Add a redirect
          </Button>
        ),
      )}
      <SettingsGroup id="redirects" title="Old address to new page">
        {adding && (
          <div className="px-4 py-3">
            <RedirectForm data={data} onDone={() => setAdding(false)} />
          </div>
        )}
        {data.redirects.length === 0 && !adding && (
          <p className="px-4 py-3 text-[13px] text-muted-foreground">No redirects yet.</p>
        )}
        {data.redirects.map((redirect) => (
          <div key={redirect.fromPath} className="flex items-center gap-2 px-4 py-2.5 text-[13px]">
            <span className="min-w-0 truncate">{redirect.fromPath}</span>
            <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{redirect.toPath}</span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">
              {redirectReason(redirect.reason)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove the redirect from ${redirect.fromPath}`}
              disabled={remove.isPending}
              className="text-muted-foreground hover:text-destructive"
              onClick={() => remove.mutate(redirect.fromPath)}
            >
              <Trash2 aria-hidden className="size-3.5" />
            </Button>
          </div>
        ))}
      </SettingsGroup>
    </>
  );
}

function RedirectForm({
  data,
  fromPath,
  onDone,
}: {
  data: SeoReviewResponse;
  fromPath?: string;
  onDone: () => void;
}) {
  const project = useProject();
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(fromPath ?? '');
  const [to, setTo] = useState(data.pages.find((page) => page.inSearch)?.path ?? '/');
  const save = useMutation({
    mutationFn: () => addRedirect(project.id, { fromPath: from.trim(), toPath: to }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: seoKeys.review(project.id) });
      toast(
        data.published
          ? 'Redirect added. It works on your live site within a minute.'
          : 'Redirect added.',
      );
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (from.trim()) save.mutate();
      }}
    >
      <Input
        aria-label="Old address"
        value={from}
        placeholder="/old-page"
        readOnly={Boolean(fromPath)}
        className={cn('h-8 w-44 text-[13px]', SETTING_FIELD)}
        onChange={(event) => setFrom(event.target.value)}
      />
      <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
      <select
        aria-label="Send visitors to"
        value={to}
        onChange={(event) => setTo(event.target.value)}
        className={cn('h-8 max-w-full rounded-md border px-2 text-[13px]', SETTING_FIELD)}
      >
        {data.pages
          .filter((page) => !page.path.includes(':'))
          .map((page) => (
            <option key={page.path} value={page.path}>
              {page.path === '/' ? 'Home' : page.title} ({page.path})
            </option>
          ))}
      </select>
      <Button type="submit" size="sm" disabled={save.isPending || !from.trim()}>
        {save.isPending ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}

/** AS4.6: the Business Profile matters most for a local business; its visits show as Google Maps. */
function GoogleMaps({ link }: { link: string }) {
  return (
    <SettingsGroup id="google-maps" title="Three steps">
      <ol className="flex list-decimal flex-col gap-1.5 py-3.5 pr-4 pl-8 text-[13px] text-pretty">
        <li>
          Open{' '}
          <a
            href="https://business.google.com"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            Google Business Profile
          </a>{' '}
          and add or claim your business.
        </li>
        <li>Add this address as your website, so visits from Maps show in Analytics.</li>
        <li>Ask happy customers for a review: reviews count most for local searches.</li>
      </ol>
      <div className="flex items-center gap-2 px-4 py-3">
        <code className="min-w-0 flex-1 truncate rounded-md bg-mist px-2.5 py-1.5 text-xs">
          {link}
        </code>
        <CopyButton value={link} size="sm" />
      </div>
    </SettingsGroup>
  );
}
