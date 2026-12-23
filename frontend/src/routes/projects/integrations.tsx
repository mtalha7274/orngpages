import { ASSISTANT_PRODUCT_NAME, type GitHubLinkDto } from '@repo/shared';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { InlineError } from '@/components/common/InlineError';
import { SettingsGroup } from '@/components/common/SettingsLayout';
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
      ? { label: 'Pushing', tone: 'info' }
      : { label: 'Connected', tone: 'success' };
  }
  if (link.status === 'paused') return { label: 'Paused', tone: 'warning' };
  if (link.status === 'disconnected') return { label: 'Reconnect needed', tone: 'warning' };
  return { label: 'Push failed', tone: 'danger' };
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
        <SettingsGroup
          id="integrations"
          title="Integrations"
          description="Your own accounts, connected to this project. What’s in them stays yours."
        >
          {loading && [0, 1, 2].slice(0, owner ? 3 : 1).map((row) => <RowSkeleton key={row} />)}
          {!loading && supabase && (
            <Row
              to={integrationPath(project.id, 'supabase')}
              id="supabase"
              name="Supabase"
              about={supabase.backend?.name ?? 'Database, sign-in and files'}
              mark={<SupabaseMark className="size-6" />}
              status={supabase.backend && BACKEND_STATUS_WORDS[supabase.backend.status]}
            />
          )}
          {!loading && github && (
            <Row
              to={integrationPath(project.id, 'github')}
              id="github"
              name="GitHub"
              about={github.link?.repoFullName ?? 'Your code in your own repository'}
              mark={<GitHubMark className="size-[22px]" />}
              status={github.link && gitHubStatus(github.link)}
            />
          )}
          {!loading && chatbot && (
            <Row
              to={integrationPath(project.id, 'chatbot')}
              id="chatbot"
              name={ASSISTANT_PRODUCT_NAME}
              about={(chatbot.connected && chatbot.botName) || 'A chat that answers your visitors'}
              mark={<ChatbotMark className="size-5" />}
              status={chatbotStatus(chatbot)}
            />
          )}
        </SettingsGroup>
      )}
      {!loading && !failed && none && (
        <p className="px-9 pt-6 text-[13px] text-muted-foreground @lg:px-12">
          Nothing is connected to this project.
        </p>
      )}
    </div>
  );
}

const ROW = 'flex items-center gap-3.5 px-4 py-3.5';

function Row({
  to,
  id,
  name,
  about,
  mark,
  status,
}: {
  to: string;
  id: IntegrationId;
  name: string;
  about: string;
  mark: ReactNode;
  /** Null: not connected yet. */
  status: Status | null;
}) {
  return (
    <Link
      to={to}
      aria-label={`${name}, ${status?.label ?? 'not connected'}`}
      aria-describedby={`${id}-about`}
      className={`${ROW} transition-colors outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.06]`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-foreground/[0.08] bg-foreground/[0.03]">
        {mark}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium">{name}</span>
        <span
          id={`${id}-about`}
          className="line-clamp-2 text-[13px] break-words text-muted-foreground"
        >
          {about}
        </span>
      </span>
      {status ? (
        <StatusPill tone={status.tone}>{status.label}</StatusPill>
      ) : (
        <span className="shrink-0 text-[13px] font-medium">Connect</span>
      )}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

function RowSkeleton() {
  return (
    <div className={ROW} aria-hidden>
      <Skeleton className="size-10 shrink-0 rounded-xl" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex h-5 items-center">
          <Skeleton className="h-3.5 w-20" />
        </span>
        <span className="flex h-5 items-center">
          <Skeleton className="h-3 w-56 max-w-full" />
        </span>
      </span>
    </div>
  );
}
