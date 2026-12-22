import { type Project, SlugSchema } from '@repo/shared';
import {
  type Deployment,
  MAKE_REAL_PUBLISH_OPTION,
  PUBLISH_SAFETY_CODES,
  PUBLISH_SAFETY_MESSAGES,
  SITE_BROKEN_MESSAGE,
} from '@repo/shared/publish';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { useBuilderChat, useCanAskAi } from '@/features/auth/hooks';
import { useEntitlement } from '@/edition/registry';
import { siteStatus } from '@/features/projects/site-status';
import { LiveAddress } from '@/features/share/LiveAddress';
import { queryKeys } from '@/lib/api/query-keys';
import { isApiError } from '@/lib/api/errors';
import { env } from '@/lib/env';
import { reportError } from '@/lib/sentry';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  checkSlugAvailability,
  createDeployment,
  getDeployment,
  publishReadinessQuery,
  updateSlug,
} from './api';
import { BackendNotes } from './BackendNotes';
import { ChangeAddressDialog } from './ChangeAddressDialog';
import { changesSincePublish } from './button-state';
import { useCanGoLive } from './can-go-live';

/** `held` / `blocked` (SECURITY-FIXES-PLAN SF1.4): the scam check stopped this publish; the live version is unchanged.
 * `not-ready`: the server refused because the project doesn't load (any other reason is `refused`, in the server's words).
 * `sample` (BUILDER-ENHANCEMENTS K4): an app still on sample data: set it up for real first, or publish a demo. */
type Step =
  | 'sheet'
  | 'sample'
  | 'progress'
  | 'success'
  | 'failure'
  | 'held'
  | 'blocked'
  | 'not-ready'
  | 'refused';

/** The server said no for a reason the owner can act on (a plan's live-site limit, no plan): its own words. */
interface Refusal {
  code: string;
  message: string;
}

const DEPLOYMENT_STEP_LABEL: Record<Deployment['status'], string> = {
  PREPARING: 'Preparing…',
  BUILDING: 'Building your project…',
  LIVE: 'Live',
  FAILED: 'Failed',
};

const NOT_READY_CODE = 'NOT_READY';
const POLL_MS = 900;
const SLUG_DEBOUNCE_MS = 350;

interface PublishPanelProps {
  project: Project;
  /** Back from checkout (`?resume=publish`): the owner already pressed Publish, so go straight on. */
  autoStart?: boolean;
  onClose: () => void;
  /** True while a publish runs, so the popover stays open until it settles. */
  onLockChange?: (locked: boolean) => void;
}

/**
 * The Publish popover, under the Publish button: where the project lives (its address, picked here on the first
 * publish and checked as it's typed), whether it's live and how much changed, and one button. Nothing else: the old
 * "Before you go live" list is gone. Past Free's one live project (OF1.10), Publish saves the address and goes to the
 * plans page, which comes back here and publishes (`?resume=publish`).
 */
export function PublishPanel({ project, autoStart, onClose, onLockChange }: PublishPanelProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // MCP-FIRST-PLAN MF1.5: without the AI chat, the owner's own AI does the fixing and the setting up.
  const builderChat = useBuilderChat();
  const canAskAi = useCanAskAi();
  const isFirstPublish = project.liveContentVersion === null;
  const entitled = useCanGoLive(project);
  const [step, setStep] = useState<Step>('sheet');
  const [slug, setSlug] = useState(isFirstPublish ? '' : project.slug);
  // Errors on the address show once the owner tries to publish, not while they type.
  const [showSlugError, setShowSlugError] = useState(false);
  // 2026-12-08: a live site's address changes in a popup (the popover stays open behind it).
  const [changingAddress, setChangingAddress] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval>>(undefined);

  useEffect(() => () => clearInterval(pollRef.current), []);
  useEffect(() => {
    onLockChange?.(step === 'progress' || changingAddress);
  }, [step, changingAddress, onLockChange]);
  useEffect(() => () => onLockChange?.(false), [onLockChange]);

  // K4: an app still on sample data offers to set up accounts and saved data before it goes live.
  const readiness = useQuery(publishReadinessQuery(project.id));
  const onSampleData = readiness.data?.sampleData === true;

  const debouncedSlug = useDebouncedValue(slug, SLUG_DEBOUNCE_MS);
  const availability = useQuery({
    queryKey: ['slug-availability', project.id, debouncedSlug],
    queryFn: () => checkSlugAvailability(project.id, debouncedSlug),
    enabled: isFirstPublish && debouncedSlug.length >= 3 && debouncedSlug !== project.slug,
  });
  const slugTaken = Boolean(availability.data && !availability.data.available);
  const slugProblem = !isFirstPublish
    ? null
    : slug === ''
      ? 'Choose an address first.'
      : (SlugSchema.safeParse(slug).error?.issues[0]?.message ??
        (slugTaken ? 'That address is taken.' : null));

  const poll = (id: string) => {
    clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      const latest = await getDeployment(id).catch(() => null);
      if (!latest) {
        return;
      }
      setDeployment(latest);
      if (latest.status === 'LIVE' || latest.status === 'FAILED') {
        clearInterval(pollRef.current);
        if (latest.status === 'FAILED') {
          reportError(new Error(`Deployment ${latest.id} failed`));
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
        setStep(latest.status === 'LIVE' ? 'success' : 'failure');
      }
    }, POLL_MS);
  };

  const deploy = async () => {
    setStep('progress');
    try {
      const created = await createDeployment(project.id);
      setDeployment(created);
      poll(created.id);
    } catch (error) {
      const code = isApiError(error) ? error.code : null;
      // 2026-12-13: any other 4xx is a refusal with a reason (the live-site limit, no plan, taken down), not "something
      // went wrong on our end" with a Try again that can't work.
      const refused =
        isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;
      if (refused) setRefusal({ code: error.code, message: error.message });
      setStep(
        code === PUBLISH_SAFETY_CODES.held
          ? 'held'
          : code === PUBLISH_SAFETY_CODES.blocked
            ? 'blocked'
            : code === NOT_READY_CODE && isApiError(error) && error.message === SITE_BROKEN_MESSAGE
              ? 'not-ready'
              : refused
                ? 'refused'
                : 'failure',
      );
    }
  };

  // Back from checkout with a plan: carry on with the publish the owner started.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStart && entitled && readiness.isFetched && !autoStarted.current) {
      autoStarted.current = true;
      if (onSampleData) {
        setStep('sample');
      } else {
        void deploy();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, entitled, readiness.isFetched]);

  /** Address saved → a plan if there's none (the plans page comes back here) → live. */
  const publish = async () => {
    if (slugProblem) {
      setShowSlugError(true);
      return;
    }
    setBusy(true);
    try {
      if (isFirstPublish && slug !== project.slug) {
        try {
          await updateSlug(project.id, slug);
          await queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id) });
        } catch {
          toast.error("Couldn't save that address. It may have just been taken; try another.");
          return;
        }
      }
      if (!entitled) {
        const params = new URLSearchParams({
          checkout: 'start',
          returnTo: 'builder',
          projectId: project.id,
          resume: 'publish',
        });
        onClose();
        void navigate(`/billing?${params.toString()}`);
        return;
      }
      if (onSampleData) {
        setStep('sample');
        return;
      }
      await deploy();
    } finally {
      setBusy(false);
    }
  };

  /** K4: the agent sets up sign-in, saved data and who sees what (one change), then publishes. */
  const setUpAndPublish = () => {
    onClose();
    useDraftPrefillStore
      .getState()
      .sendNow(
        'Set up accounts and saved data, then publish',
        project.id,
        MAKE_REAL_PUBLISH_OPTION,
      );
  };

  const askAiToFix = () => {
    onClose();
    useDraftPrefillStore
      .getState()
      .prefill(
        'My project has a problem that stops it from loading. Please fix it so I can publish.',
        project.id,
        [
          {
            type: 'check',
            label: 'The project doesn’t load',
            detail: 'Publishing stopped: the site fails to build or render.',
          },
        ],
      );
  };

  const status = siteStatus(project);
  const changeCount = changesSincePublish(project);
  const upToDate = !isFirstPublish && status !== 'offline' && changeCount === 0;
  // Already the custom domain once one is connected, on the scheme the site is served on.
  const liveUrl = project.liveUrl;

  if (step === 'progress') {
    return (
      <Section title="Publishing">
        <Progress
          value={deployment?.status === 'BUILDING' ? 66 : deployment?.status === 'LIVE' ? 100 : 25}
        />
        <p className="text-xs text-muted-foreground">
          {deployment ? DEPLOYMENT_STEP_LABEL[deployment.status] : 'Preparing…'}
        </p>
      </Section>
    );
  }

  if (step === 'success') {
    const url = deployment?.url ?? liveUrl;
    return (
      <Section title="You're live" badge={<LiveBadge />}>
        {url && <LiveAddress url={url} />}
        <DomainRow project={project} onClose={onClose} />
      </Section>
    );
  }

  if (step === 'sample') {
    return (
      <Section title="Before it goes live">
        <p className="text-xs text-muted-foreground">
          {builderChat
            ? 'Your app uses sample data. Set up accounts and saved data first?'
            : 'Your app uses sample data. Ask your own AI to set up accounts and saved data first, or publish it as a demo.'}
        </p>
        {builderChat && (
          <Button type="button" className="w-full" onClick={setUpAndPublish}>
            Set up and publish
          </Button>
        )}
        <Button type="button" variant="ghost" className="w-full" onClick={() => void deploy()}>
          Publish as a demo
        </Button>
        <p className="-mt-1 text-center text-xs text-muted-foreground">
          A demo shows the sample data. Visitors' changes stay in their own browser.
        </p>
      </Section>
    );
  }

  if (step === 'held') {
    return (
      <Section title="Almost there">
        <p className="text-xs text-muted-foreground">
          {PUBLISH_SAFETY_MESSAGES.held} We'll email you when it's live
          {isFirstPublish ? '.' : ', and your current site stays up meanwhile.'}
        </p>
      </Section>
    );
  }

  if (step === 'blocked') {
    return (
      <Section title="This site can't be published">
        <p className="text-xs text-muted-foreground">{PUBLISH_SAFETY_MESSAGES.blocked}</p>
      </Section>
    );
  }

  if (step === 'not-ready') {
    return (
      <Section title="Not ready yet">
        <p className="text-xs text-muted-foreground">
          {canAskAi
            ? 'Your project has a problem that stops it from loading.'
            : 'Your project has a problem that stops it from loading. Ask your own AI to fix it, then publish again.'}
        </p>
        {canAskAi && (
          <Button type="button" onClick={askAiToFix}>
            {builderChat ? 'Ask the AI to fix it' : 'Ask your AI to fix it'}
          </Button>
        )}
      </Section>
    );
  }

  if (step === 'refused' && refusal) {
    return (
      <Section title="Can’t publish yet">
        <p className="text-xs text-muted-foreground">{refusal.message}</p>
        {refusal.code === 'LIVE_PROJECT_LIMIT' && (
          <Button asChild>
            <Link to="/projects" onClick={onClose}>
              See your projects
            </Link>
          </Button>
        )}
        {refusal.code === 'PAYMENT_REQUIRED' && (
          <Button asChild>
            <Link to="/billing" onClick={onClose}>
              See plans
            </Link>
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={() => setStep('sheet')}>
          Back
        </Button>
      </Section>
    );
  }

  if (step === 'failure') {
    return (
      <Section title="That didn't work">
        <p className="text-xs text-muted-foreground">
          Something went wrong on our end. Your project wasn't affected.
        </p>
        <Button type="button" onClick={() => void deploy()}>
          Try again
        </Button>
      </Section>
    );
  }

  return (
    <Section
      title="Publish"
      badge={status === 'live' || status === 'live-unpublished' ? <LiveBadge /> : undefined}
      aside={
        isFirstPublish
          ? 'Not live yet'
          : status === 'offline'
            ? 'Offline'
            : upToDate
              ? 'Up to date'
              : `${changeCount} new change${changeCount === 1 ? '' : 's'}`
      }
    >
      {isFirstPublish ? (
        <AddressInput
          slug={slug}
          onChange={setSlug}
          onEnter={() => void publish()}
          problem={showSlugError ? slugProblem : null}
          suggestions={slugTaken ? (availability.data?.suggestions ?? []) : null}
          hint="Short, like your business name. You can add your own domain later."
        />
      ) : (
        liveUrl && (
          <div className="flex flex-col gap-1">
            <LiveAddress url={liveUrl} />
            {!project.customDomain && (
              <button
                type="button"
                className="self-start px-1 text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                onClick={() => setChangingAddress(true)}
              >
                Change address
              </button>
            )}
          </div>
        )
      )}
      {!isFirstPublish && (
        <ChangeAddressDialog
          project={project}
          open={changingAddress}
          onOpenChange={setChangingAddress}
        />
      )}

      <BackendNotes readiness={readiness.data} />

      <Button
        type="button"
        className="w-full"
        onClick={() => void publish()}
        disabled={busy || upToDate}
      >
        {isFirstPublish || status === 'offline' ? 'Publish' : upToDate ? 'Up to date' : 'Update'}
      </Button>
      {!entitled && (
        <p className="-mt-1 text-center text-xs text-muted-foreground">
          Free keeps one project live. Next you'll pick a plan to publish this one too.
        </p>
      )}
      <DomainRow project={project} onClose={onClose} />
    </Section>
  );
}

/** The address field: `name.<root domain>`, checked as it's typed, with what's wrong or a hint under it. */
function AddressInput({
  slug,
  onChange,
  onEnter,
  problem,
  suggestions,
  hint,
}: {
  slug: string;
  onChange: (slug: string) => void;
  onEnter: () => void;
  problem: string | null;
  /** Set when the address is taken: other addresses to pick from. */
  suggestions: readonly string[] | null;
  hint: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label
        className={cn(
          'flex h-9 items-center rounded-full bg-foreground/[0.05] pr-3.5 pl-3.5 ring-1 ring-foreground/[0.06] transition-shadow focus-within:ring-foreground/25',
          (problem || suggestions) && 'ring-destructive/60',
        )}
      >
        <input
          value={slug}
          onChange={(event) =>
            onChange(event.target.value.toLowerCase().replaceAll(/[^a-z0-9-]/g, ''))
          }
          onKeyDown={(event) => event.key === 'Enter' && onEnter()}
          placeholder="your-business"
          aria-label="Web address"
          aria-invalid={problem !== null}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <span className="shrink-0 text-sm text-muted-foreground">.{env.VITE_ROOT_DOMAIN}</span>
      </label>
      {suggestions ? (
        <p className="text-xs text-destructive">
          That address is taken.
          {suggestions.length > 0 && (
            <>
              {' '}
              Try{' '}
              {suggestions.map((suggestion, index) => (
                <span key={suggestion}>
                  {index > 0 && ', '}
                  <button
                    type="button"
                    className="underline underline-offset-2"
                    onClick={() => onChange(suggestion)}
                  >
                    {suggestion}
                  </button>
                </span>
              ))}
              .
            </>
          )}
        </p>
      ) : problem ? (
        <p className="text-xs text-destructive">{problem}</p>
      ) : (
        <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function Section({
  title,
  badge,
  aside,
  children,
}: {
  title: string;
  badge?: ReactNode;
  aside?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {badge}
        {aside && <span className="ml-auto text-xs text-muted-foreground">{aside}</span>}
      </div>
      {children}
    </div>
  );
}

function LiveBadge() {
  return (
    <span className="flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-soft-foreground">
      <span aria-hidden className="size-1.5 rounded-full bg-success" />
      Live
    </span>
  );
}

/**
 * Last in the popover (2026-12-08): the project's own domain. With a plan: connect one, or manage the one that's
 * connected. On Free: custom domains come with a plan, so Upgrade.
 */
function DomainRow({
  project,
  onClose,
}: {
  project: Pick<Project, 'id' | 'customDomain'>;
  onClose: () => void;
}) {
  const { entitled, isLoading } = useEntitlement();
  if (isLoading) return null;
  if (!entitled && !project.customDomain) {
    return (
      <div className="flex items-center justify-between gap-3 border-t border-foreground/10 pt-3">
        <span className="min-w-0 text-xs text-muted-foreground">
          Use your own domain, like yourbusiness.com
        </span>
        <Button size="sm" variant="outline" asChild>
          <Link to="/billing#plans" onClick={onClose}>
            Upgrade
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <Link
      to={`/projects/${project.id}/settings#domains`}
      onClick={onClose}
      className="flex items-center justify-between gap-2 border-t border-foreground/10 px-1 pt-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
    >
      {project.customDomain ? 'Domain settings' : 'Use your own domain, like yourbusiness.com'}
      <ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
    </Link>
  );
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
