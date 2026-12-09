import type {
  DomainDiagnosticsRecord,
  DomainEmailCheck,
  DomainInstructionRecord,
  DomainState,
} from '@repo/shared/domains';
import { normalizeDomainInput } from '@repo/shared/domains';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Loader2,
  MailCheck,
  RefreshCw,
  Send,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { toast } from '@/lib/toast';
import { copyText } from '@/components/common/CopyButton';
import { InlineError } from '@/components/common/InlineError';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  checkDomainNow,
  connectDomain,
  domainEmailCheck,
  domainQuery,
  removeDomain,
} from '@/features/domains/api';
import {
  DNS_LINKS,
  guideFor,
  REGISTRAR_GUIDES,
  tabFor,
  type GuideRegistrar,
} from '@/features/domains/guides';
import { useEntitlement } from '@/edition/registry';
import { useProject } from '@/features/projects/use-project';
import { useCountdown } from '@/hooks/use-countdown';
import { isApiError } from '@/lib/api/errors';
import { env } from '@/lib/env';
import { SETTINGS_PILL_FIELD } from '@/components/common/SettingsLayout';
import { cn } from '@/lib/utils';
import { queryKeys } from '@/lib/api/query-keys';
import { ownerViewUrl } from '@/lib/owner-link';

const CHECK_COOLDOWN_MS = 10_000;
/** N4.3: while this page is open, check this often instead of waiting for the worker's schedule. */
const AUTO_CHECK_MS = 20_000;

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** EXPERIENCE-PLAN U8.1: said before anything changes. We only add website records; mail stays untouched. */
export function EmailSafety({ check }: { check: DomainEmailCheck }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-success-soft/60 p-3 text-sm">
      <MailCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
      <p>
        {check.hasEmail ? (
          <>
            Your email{check.provider ? ` (${check.provider})` : ''} keeps working. We only add the
            two website records and never touch your mail settings (MX).{' '}
          </>
        ) : (
          <>We only add the two website records, so anything else on your domain stays as it is. </>
        )}
        <strong>Don't change your nameservers</strong>: that's the one thing that could move your
        email.
      </p>
    </div>
  );
}

function AddDomainForm({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const project = useProject();
  const [value, setValue] = useState('');
  const preview = normalizeDomainInput(value);
  const apex = useDebounced(preview?.apexHostname ?? null, 500);
  const email = useQuery({
    queryKey: ['domain-email', apex],
    queryFn: ({ signal }) => domainEmailCheck(projectId, apex!, signal),
    enabled: Boolean(apex),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const connect = useMutation({
    mutationFn: (domain: string) => connectDomain(projectId, domain),
    onSuccess: (state) => {
      queryClient.setQueryData(queryKeys.domain(projectId), state);
    },
    onError: (error) => {
      toast(isApiError(error) ? error.message : "That domain didn't work. Try again.");
    },
  });

  // Settings → Domains → Custom domain: the row says what it is, so this is just the field and what happens next.
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (preview) {
            connect.mutate(value);
          }
        }}
      >
        <div className="flex flex-col gap-2 @md:flex-row">
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="yourbusiness.com"
            aria-label="Your domain"
            className={cn(SETTINGS_PILL_FIELD, '@md:flex-1')}
          />
          <Button type="submit" size="sm" disabled={!preview || connect.isPending}>
            {connect.isPending ? 'Connecting…' : 'Continue'}
          </Button>
        </div>
        {preview && (
          <p className="text-xs text-muted-foreground">
            We'll set up <strong className="text-foreground">{preview.hostname}</strong> and send{' '}
            <strong className="text-foreground">{preview.apexHostname}</strong> visitors there. Then
            we walk you through the DNS changes.
          </p>
        )}
        {preview && email.data && <EmailSafety check={email.data} />}
      </form>
      {!project.liveUrl && (
        <p className="text-xs text-muted-foreground">
          It shows your project once it's published.{' '}
          <Link
            to={`/projects/${projectId}`}
            className="text-foreground underline underline-offset-4"
          >
            Publish now
          </Link>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Don't have a domain yet? Any registrar works. Try{' '}
        <a
          href="https://namecheap.com"
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          Namecheap
        </a>{' '}
        or{' '}
        <a
          href="https://godaddy.com"
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          GoDaddy
        </a>
        .
      </p>
      {/* TODO Phase 2: in-app domain purchase */}
      {/* TODO Phase 2: Domain Connect one-click setup (GoDaddy, IONOS, Cloudflare write the records for the owner). */}
    </div>
  );
}

type StepState = 'done' | 'active' | 'waiting' | 'failed';

const STEP_WORD: Record<StepState, string> = {
  done: 'Done',
  active: 'Waiting',
  waiting: 'Waiting',
  failed: 'Needs a fix',
};

/** Re-renders every second, for "last checked 12s ago". */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 10) {
    return 'just now';
  }
  if (seconds < 60) {
    return `${seconds}s ago`;
  }
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

function findingFor(
  record: DomainInstructionRecord,
  diagnostics: DomainDiagnosticsRecord[],
): DomainDiagnosticsRecord | undefined {
  return diagnostics.find((item) => item.type === record.type && item.host === record.host);
}

/** "A" for the apex record, "www" for the CNAME: how owners tell the two apart. */
function recordLabel(record: { type: string; host: string }): string {
  return record.host === 'www' ? 'www' : record.type;
}

/** DOMAIN-PAGE-DESIGN K1.2: a bar per step, with its state in words under the label (colour alone isn't enough). */
function Progress({ steps }: { steps: { label: string; state: StepState }[] }) {
  return (
    <ol className="grid grid-cols-3 gap-3">
      {steps.map((step) => (
        <li key={step.label} className="flex flex-col gap-1.5">
          <span
            className={cn(
              'h-1.5 rounded-full',
              step.state === 'done' && 'bg-success',
              step.state === 'active' && 'animate-pulse bg-warning motion-reduce:animate-none',
              step.state === 'waiting' && 'bg-muted',
              step.state === 'failed' && 'bg-destructive',
            )}
          />
          <span className="text-xs font-medium">{step.label}</span>
          <span
            className={cn(
              'text-xs',
              step.state === 'done' && 'text-success',
              step.state === 'active' && 'text-warning-soft-foreground',
              step.state === 'waiting' && 'text-muted-foreground',
              step.state === 'failed' && 'text-destructive',
            )}
          >
            {STEP_WORD[step.state]}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** K2.1: the value itself copies on click, with a small always-visible icon (owners are often on touch screens). */
function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const timer = copied ? setTimeout(() => setCopied(false), 1500) : undefined;
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(value).then((ok) =>
          ok ? setCopied(true) : toast.error("Couldn't copy. Select the text and copy it instead."),
        );
      }}
      className="group inline-flex max-w-full items-center gap-1.5 rounded-full px-1.5 py-0.5 text-left font-mono text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={`Copy ${label} ${value}`}
      title="Copy"
    >
      <span className="truncate">{value}</span>
      {copied ? (
        <Check aria-hidden className="size-3.5 shrink-0 text-success" />
      ) : (
        <Copy
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
        />
      )}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </button>
  );
}

/** K2.2: a dot plus a word. Only "Verified" or "Not yet": the DNS detail behind a mismatch means nothing to most
 * owners, and the status card above already says which record to change. */
function RecordStatus({ finding }: { finding: DomainDiagnosticsRecord['finding'] | undefined }) {
  const look =
    finding === 'found'
      ? { word: 'Verified', dot: 'bg-success', text: 'text-success' }
      : { word: 'Not yet', dot: 'bg-warning', text: 'text-warning-soft-foreground' };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap',
        look.text,
      )}
    >
      <span aria-hidden className={cn('size-2 rounded-full', look.dot)} />
      {look.word}
    </span>
  );
}

/** K2: the records to add, laid out like the registrar's own DNS table (Type · Name · Value · TTL). On phones each
 * record is two lines in the same order (K2.6). */
function RecordsTable({
  records,
  diagnostics,
}: {
  records: DomainInstructionRecord[];
  diagnostics: DomainDiagnosticsRecord[];
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="hidden w-full table-fixed text-sm sm:table">
        <colgroup>
          <col className="w-20" />
          <col className="w-24" />
          <col />
          <col className="w-20" />
          <col className="w-32" />
        </colgroup>
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="px-4 py-2 font-normal">Type</th>
            <th className="px-2 py-2 font-normal">Name</th>
            <th className="px-2 py-2 font-normal">Value</th>
            <th className="px-2 py-2 font-normal">TTL</th>
            <th className="px-4 py-2 text-right font-normal">Status</th>
          </tr>
        </thead>
        <tbody>
          {records.map((record) => {
            const finding = findingFor(record, diagnostics);
            return (
              <tr key={`${record.type}-${record.host}`} className="border-b last:border-b-0">
                <td className="px-4 py-2.5 font-medium">{record.type}</td>
                <td className="px-1 py-2.5">
                  <CopyValue value={record.host} label="name" />
                </td>
                <td className="px-1 py-2.5">
                  <CopyValue value={record.value} label="value" />
                </td>
                <td className="px-2 py-2.5 whitespace-nowrap text-muted-foreground">
                  {record.ttl}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <RecordStatus finding={finding?.finding} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <ul className="divide-y sm:hidden">
        {records.map((record) => {
          const finding = findingFor(record, diagnostics);
          return (
            <li key={`${record.type}-${record.host}`} className="flex flex-col gap-1 px-3 py-2.5">
              <div className="flex items-center gap-2 text-sm">
                <span className="w-14 font-medium">{record.type}</span>
                <CopyValue value={record.host} label="name" />
                <span className="text-xs text-muted-foreground">{record.ttl}</span>
                <span className="ml-auto">
                  <RecordStatus finding={finding?.finding} />
                </span>
              </div>
              <CopyValue value={record.value} label="value" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** K3: leftovers to delete, in their own table so "add" and "delete" never mix. */
function DeleteTable({ records }: { records: DomainDiagnosticsRecord[] }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <h2 className="text-sm font-medium">Delete these old records</h2>
        <p className="text-xs text-muted-foreground">
          They send some visitors to an old page instead of your project.
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <table className="hidden w-full table-fixed text-sm sm:table">
          <colgroup>
            <col className="w-20" />
            <col className="w-24" />
            <col />
            <col className="w-32" />
          </colgroup>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-normal">Type</th>
              <th className="px-2 py-2 font-normal">Name</th>
              <th className="px-2 py-2 font-normal">Value</th>
              <th className="px-4 py-2 text-right font-normal">Status</th>
            </tr>
          </thead>
          <tbody>
            {records.map((record) => {
              const values = (record.observedValue ?? '').split(',').map((value) => value.trim());
              return (
                <tr key={`${record.type}-${record.host}`} className="border-b last:border-b-0">
                  <td className="px-4 py-2.5 font-medium">{record.type}</td>
                  <td className="px-2 py-2.5 font-mono">{record.host}</td>
                  <td className="px-2 py-2.5" title={values.join('\n')}>
                    <span className="block truncate font-mono text-xs">
                      {values[0]}
                      {values.length > 1 && (
                        <span className="font-sans text-muted-foreground">
                          {' '}
                          ({values.length} records)
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
                      <span aria-hidden className="size-2 rounded-full bg-destructive" />
                      Delete
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <ul className="divide-y sm:hidden">
          {records.map((record) => {
            const values = (record.observedValue ?? '').split(',').map((value) => value.trim());
            return (
              <li key={`${record.type}-${record.host}`} className="flex flex-col gap-1 px-3 py-2.5">
                <div className="flex items-center gap-2 text-sm">
                  <span className="w-14 font-medium">{record.type}</span>
                  <span className="font-mono">{record.host}</span>
                  <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
                    <span aria-hidden className="size-2 rounded-full bg-destructive" />
                    Delete
                  </span>
                </div>
                {values.map((value) => (
                  <span key={value} className="font-mono text-xs break-all text-muted-foreground">
                    {value}
                  </span>
                ))}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** N5.5: many owners have someone else run their domain. A prefilled email hands them the two records. */
function forwardHref(state: DomainState): string {
  const lines = state.instructions.records.map(
    (record) => `${record.type}   ${record.host}   ${record.value}`,
  );
  const body = [
    `Hi, could you add these 2 DNS records to ${state.connection.apexHostname}?`,
    '',
    ...lines,
    '',
    'Please only add these (no nameserver changes), and turn off any proxy (orange cloud) on them.',
    'Thanks!',
  ].join('\n');
  return `mailto:?subject=${encodeURIComponent(`DNS records for ${state.connection.apexHostname}`)}&body=${encodeURIComponent(body)}`;
}

/** Custom domain management, embedded in Settings. */
/** OFFER-PLAN OF1.10: on Free the project lives at its own address; a custom domain comes with a plan. */
function DomainNeedsPlan() {
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">
        Your project lives at its free address. Connecting a domain you own comes with every plan.
      </p>
      <Link to="/billing#plans" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
        See plans
      </Link>
    </div>
  );
}

export function DomainConnection() {
  const project = useProject();
  const queryClient = useQueryClient();
  const { entitled } = useEntitlement();
  const query = useQuery({
    ...domainQuery(project.id),
    refetchInterval: (result) => {
      const status = result.state.data?.connection.status;
      return status && status !== 'CONNECTED' && status !== 'STALE' ? 4000 : false;
    },
  });
  const [tab, setTab] = useState<GuideRegistrar | null>(null);
  const cooldown = useCountdown();
  const now = useNow();

  const remove = useMutation({
    mutationFn: () => removeDomain(project.id),
    onSuccess: () => {
      queryClient.setQueryData(queryKeys.domain(project.id), null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id) });
      toast('Domain removed');
    },
  });

  const checkNow = useMutation({
    mutationFn: () => checkDomainNow(project.id),
    onSuccess: (state) => {
      queryClient.setQueryData(queryKeys.domain(project.id), state);
      cooldown.start(CHECK_COOLDOWN_MS / 1000);
    },
    onError: (error) => {
      cooldown.start(isApiError(error) ? (error.retryAfterSeconds ?? 10) : 10);
    },
  });

  // N4.3: checks run on their own while the page is open. Skipped once connected or stale, so the page never
  // restarts a paused schedule by itself; errors (like the rate limit) just wait for the next tick.
  const status = query.data?.connection.status;
  const autoCheck = status !== undefined && status !== 'CONNECTED' && status !== 'STALE';
  useEffect(() => {
    const timer = autoCheck
      ? setInterval(() => {
          void checkDomainNow(project.id)
            .then((state) => queryClient.setQueryData(queryKeys.domain(project.id), state))
            .catch(() => undefined);
        }, AUTO_CHECK_MS)
      : undefined;
    return () => clearInterval(timer);
  }, [autoCheck, project.id, queryClient]);

  const pendingApex =
    query.data && query.data.connection.status !== 'CONNECTED'
      ? query.data.connection.apexHostname
      : null;
  const emailCheck = useQuery({
    queryKey: ['domain-email', pendingApex],
    queryFn: ({ signal }) => domainEmailCheck(project.id, pendingApex!, signal),
    enabled: Boolean(pendingApex),
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (query.isPending) {
    return <FullPageSpinner />;
  }

  if (query.isError) {
    return (
      <InlineError message="Domain details didn’t load." onRetry={() => void query.refetch()} />
    );
  }

  const state = query.data;
  if (!state) {
    return entitled ? <AddDomainForm projectId={project.id} /> : <DomainNeedsPlan />;
  }

  const { connection, instructions, diagnostics } = state;

  if (connection.status === 'CONNECTED') {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-success">
          <CheckCircle2 aria-hidden className="size-4" />
          <h3 className="text-[13px] font-semibold text-foreground">You're live</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          <strong className="text-foreground">{connection.hostname}</strong> is your project's
          address now, secured with HTTPS. Visitors to {connection.apexHostname} are sent there
          automatically.
        </p>
        <div className="flex flex-wrap gap-1.5">
          <Button asChild size="sm" variant="outline">
            <a
              href={ownerViewUrl(`https://${connection.hostname}`)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open your project <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => {
              if (
                confirm(
                  `Remove ${connection.hostname}? Your project stays available at ${project.slug}.${env.VITE_ROOT_DOMAIN}.`,
                )
              ) {
                remove.mutate();
              }
            }}
          >
            Remove domain
          </Button>
        </div>
      </div>
    );
  }

  const detected = tabFor(connection.registrarHint);
  const detectedGuide = guideFor(detected);
  const activeTab = tab ?? detected;
  const guide = guideFor(activeTab);
  const providerName = detectedGuide.label;
  const records = diagnostics.records;
  const extraRecords = diagnostics.extraRecords ?? [];
  const recordsDone = records.length > 0 && records.every((record) => record.finding === 'found');
  const firstWrong = records.find((record) => record.finding === 'wrong');
  const missing = records.filter((record) => record.finding !== 'found');
  const broken = connection.status === 'MISCONFIGURED';
  const stale = connection.status === 'STALE';

  const steps: { label: string; state: StepState }[] = [
    {
      label: 'DNS records',
      state: recordsDone ? 'done' : firstWrong || broken ? 'failed' : 'active',
    },
    {
      label: 'Domain verified',
      state: diagnostics.reachable
        ? 'done'
        : recordsDone
          ? stale
            ? 'failed'
            : 'active'
          : 'waiting',
    },
    { label: 'Secure (HTTPS)', state: diagnostics.reachable ? 'active' : 'waiting' },
  ];

  // K1.1: name the record and say what to do.
  let headline = 'Waiting for your 2 records. Usually 5 to 30 minutes after you add them.';
  let danger = false;
  if (stale) {
    headline = 'We paused automatic checks. Check again once your records are in.';
    danger = true;
  } else if (broken) {
    headline = 'Your domain stopped pointing to your project. Check the records below.';
    danger = true;
  } else if (firstWrong) {
    headline = `Your ${recordLabel(firstWrong)} record points somewhere else. Change it below.`;
    danger = true;
  } else if (recordsDone) {
    headline = 'Both records found. Verifying your project…';
  } else if (missing.length === 1) {
    headline = `Your ${recordLabel(missing[0]!)} record isn't there yet.`;
  }

  const otherLinks = DNS_LINKS.filter((link) => link.key !== detected);
  const checking = checkNow.isPending || cooldown.remaining > 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4 rounded-lg bg-muted/40 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-semibold">{connection.hostname}</h3>
            <p
              className={cn('mt-1 text-sm', danger ? 'text-destructive' : 'text-muted-foreground')}
            >
              {headline}
            </p>
          </div>
          <Button
            type="button"
            variant={stale ? 'default' : 'outline'}
            size="sm"
            className="shrink-0"
            disabled={checking}
            onClick={() => checkNow.mutate()}
          >
            {checking ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : (
              <RefreshCw aria-hidden className="size-4" />
            )}
            Check now
          </Button>
        </div>
        <Progress steps={steps} />
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {autoCheck ? (
            <>
              <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
              Checking automatically
            </>
          ) : (
            'Automatic checks paused'
          )}
          {connection.lastCheckedAt && <>, last checked {ago(connection.lastCheckedAt, now)}</>}
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold">
            {recordsDone ? 'Your DNS records' : `Add these 2 records at ${providerName}`}
          </h3>
          {detectedGuide.dnsSettingsUrl && (
            <Button asChild size="sm">
              <a href={detectedGuide.dnsSettingsUrl} target="_blank" rel="noopener noreferrer">
                Open {providerName} DNS <ExternalLink aria-hidden className="size-4" />
              </a>
            </Button>
          )}
        </div>
        <RecordsTable records={instructions.records} diagnostics={records} />
        <p className="text-xs text-muted-foreground">
          Don't change your nameservers.
          {missing.some((record) => record.finding === 'missing') &&
            ' New records can take a few minutes to show up.'}
        </p>
      </div>

      {extraRecords.length > 0 && <DeleteTable records={extraRecords} />}

      <p className="text-xs text-muted-foreground">
        DNS settings:{' '}
        {otherLinks.map((link, index) => (
          <span key={link.key}>
            {index > 0 && ', '}
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:text-foreground hover:underline"
            >
              {link.label}
            </a>
          </span>
        ))}
      </p>

      <div className="flex flex-col gap-3 text-sm">
        <details className="group rounded-lg border border-separator px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
            Show me how{activeTab === 'other' ? '' : ` in ${guide.label}`}
            <ChevronDown
              aria-hidden
              className="size-4 transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <div className="flex flex-wrap gap-1 rounded-2xl bg-muted p-1 text-xs">
              {(Object.keys(REGISTRAR_GUIDES) as GuideRegistrar[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={
                    activeTab === key
                      ? 'rounded-full bg-raised px-3 py-1 font-medium shadow-sm'
                      : 'rounded-full px-3 py-1 text-muted-foreground hover:text-foreground'
                  }
                >
                  {key === 'other' ? 'Other' : REGISTRAR_GUIDES[key].label}
                </button>
              ))}
            </div>
            {guide.dnsSettingsUrl && (
              <a
                href={guide.dnsSettingsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 self-start font-medium text-primary underline-offset-4 hover:underline"
              >
                Open {guide.label} DNS <ExternalLink aria-hidden className="size-3.5" />
              </a>
            )}
            <ol className="ml-4 list-decimal space-y-1 text-muted-foreground">
              {guide.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {guide.pitfalls.map((pitfall) => (
              <p key={pitfall} className="text-xs text-muted-foreground">
                Tip: {pitfall}
              </p>
            ))}
          </div>
        </details>

        {emailCheck.data && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MailCheck aria-hidden className="size-3.5 text-success" />
            {emailCheck.data.hasEmail
              ? `Your email${emailCheck.data.provider ? ` (${emailCheck.data.provider})` : ''} keeps working. We never touch mail settings.`
              : 'Nothing else on your domain changes.'}
          </p>
        )}

        <a
          href={forwardHref(state)}
          className="flex items-center gap-1.5 self-start text-sm text-primary underline-offset-4 hover:underline"
        >
          <Send aria-hidden className="size-3.5" /> Someone else manages my domain? Email them these
          records
        </a>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>You can close this page. We'll keep checking and email you when it's live.</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive"
          onClick={() => {
            if (confirm(`Remove ${connection.hostname}?`)) {
              remove.mutate();
            }
          }}
        >
          Remove domain
        </Button>
      </div>
    </div>
  );
}
