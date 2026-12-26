import { ASSISTANT_PRODUCT_NAME, type GitHubLinkDto } from '@repo/shared';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { InlineError } from '@/components/common/InlineError';
import { StatusPill, type StatusTone } from '@/components/common/StatusPill';
import { Skeleton } from '@/components/ui/skeleton';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import { BACKEND_STATUS_WORDS } from '@/features/backend/words';
import { ChatbotMark } from '@/features/chatbot/ChatbotMark';
import { chatbotStatus } from '@/features/chatbot/words';
import { GitHubMark } from '@/features/github/GitHubMark';
import { type IntegrationId, integrationPath } from '@/features/integrations/paths';
import { useIntegrations } from '@/features/integrations/use-integrations';
import { can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';

interface Status {
  label: string;
  tone: StatusTone;
}

function gitHubStatus(link: GitHubLinkDto): Status {
  if (link.status === 'active') {
    return link.pending
      ? { label: 'Syncing', tone: 'info' }
      : { label: 'Connected', tone: 'success' };
  }
  if (link.status === 'paused') return { label: 'Paused', tone: 'warning' };
  if (link.status === 'disconnected') return { label: 'Reconnect needed', tone: 'warning' };
  if (link.hold) return { label: 'Needs your OK', tone: 'warning' };
  return { label: 'Sync failed', tone: 'danger' };
}

/** EXTERNAL-BACKEND-PLAN EB6.17: the owner's own accounts this project works with, each on a page of its own. */
export function Component() {
  const project = useProject();
  const { supabase, github, chatbot, loading, failed, retry } = useIntegrations(project);
  const owner = can(project, 'owner');
  const none = !supabase && !github && !chatbot;
  return (
    <div className="@container w-full motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0">
      <h1 className="sr-only">Integrations</h1>
      {failed && (
        <div className="px-5 pt-6 @lg:px-8">
          <InlineError message="Your integrations didn’t load." onRetry={retry} />
        </div>
      )}
      {(loading || !none) && (
        <Cards>
          {loading && [0, 1, 2].slice(0, owner ? 3 : 1).map((card) => <CardSkeleton key={card} />)}
          {!loading && supabase && (
            <Card
              to={integrationPath(project.id, 'supabase')}
              id="supabase"
              name="Supabase"
              about="Database, sign-in and files for your app"
              connected={supabase.backend?.name}
              mark={<SupabaseMark className="size-6" />}
              status={supabase.backend && BACKEND_STATUS_WORDS[supabase.backend.status]}
            />
          )}
          {!loading && github && (
            <Card
              to={integrationPath(project.id, 'github')}
              id="github"
              name="GitHub"
              about="Your code in your own repository"
              connected={github.link?.repoFullName}
              mark={<GitHubMark className="size-[22px]" />}
              status={github.link && gitHubStatus(github.link)}
            />
          )}
          {!loading && chatbot && (
            <Card
              to={integrationPath(project.id, 'chatbot')}
              id="chatbot"
              name={ASSISTANT_PRODUCT_NAME}
              about="A chat that answers your visitors"
              connected={chatbot.connected ? chatbot.botName : null}
              mark={<ChatbotMark className="size-5" />}
              status={chatbotStatus(chatbot)}
            />
          )}
        </Cards>
      )}
      {!loading && !failed && none && (
        <p className="px-9 pt-6 text-[13px] text-muted-foreground @lg:px-12">
          Nothing is connected to this project.
        </p>
      )}
    </div>
  );
}

const CARD =
  'flex aspect-square min-w-0 flex-col gap-1.5 rounded-2xl border border-foreground/[0.08] bg-card p-3 shadow-[0_1px_2px_rgb(46_53_64/0.04)] @md:gap-3 @md:p-4 dark:shadow-none';

function Cards({ children }: { children: ReactNode }) {
  return (
    <div className="px-5 pt-6 pb-8 @lg:px-8">
      <div className="grid max-w-3xl gap-3 @min-[21rem]:grid-cols-2 @2xl:grid-cols-3">
        {children}
      </div>
    </div>
  );
}

function Card({
  to,
  id,
  name,
  about,
  connected,
  mark,
  status,
}: {
  to: string;
  id: IntegrationId;
  name: string;
  /** What it's for. */
  about: string;
  /** Which database, repository or bot it is, once there is one. */
  connected?: string | null | undefined;
  mark: ReactNode;
  /** Null: not connected yet. */
  status: Status | null;
}) {
  return (
    <Link
      to={to}
      aria-label={`${name}, ${status?.label ?? 'not connected'}`}
      aria-describedby={connected ? `${id}-about ${id}-connected` : `${id}-about`}
      className={`${CARD} group transition-colors duration-200 outline-none hover:border-foreground/[0.16] hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none`}
    >
      <span className="flex items-start justify-between">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-foreground/[0.08] bg-foreground/[0.03] @md:size-12">
          {mark}
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none"
        />
      </span>
      <span className="flex min-w-0 flex-col items-start gap-0.5">
        <span className="text-sm font-medium">{name}</span>
        <span
          id={`${id}-about`}
          className="line-clamp-2 max-w-full text-[13px] leading-snug text-balance break-words text-muted-foreground"
        >
          {about}
        </span>
      </span>
      <span className="mt-auto flex min-w-0 flex-col items-start gap-1.5">
        {connected && (
          // A phone's card has no room for it: it's on the integration's own page.
          <span
            id={`${id}-connected`}
            className="hidden max-w-full truncate text-[13px] font-medium @md:block"
          >
            {connected}
          </span>
        )}
        <span className="flex h-5 max-w-full items-center">
          {status ? (
            <StatusPill tone={status.tone} className="-ml-0.5 px-2 @md:px-2.5">
              {status.label}
            </StatusPill>
          ) : (
            <span className="text-[13px] font-medium">Connect</span>
          )}
        </span>
      </span>
    </Link>
  );
}

function CardSkeleton() {
  return (
    <div className={CARD} aria-hidden>
      <Skeleton className="size-10 shrink-0 rounded-xl @md:size-12" />
      <span className="flex min-w-0 flex-col">
        <span className="flex h-5 items-center">
          <Skeleton className="h-3.5 w-20" />
        </span>
        <span className="flex h-5 items-center">
          <Skeleton className="h-3 w-36 max-w-full" />
        </span>
      </span>
      <span className="mt-auto flex h-5 items-center">
        <Skeleton className="h-3.5 w-16" />
      </span>
    </div>
  );
}
