import { Copy, LoaderCircle, type LucideIcon } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { AgentAvatar } from '@/components/agent/AgentAvatar';
import { Conversation } from '@/features/agent/components/AgentChatPanel';
import { ShellCard } from '@/features/app-shell/AppShell';
import { SidebarOpenButton } from '@/features/app-shell/SidebarToggle';
import { useCurrentSession } from '@/features/agent/use-sessions';
import { useStartChoices } from '@/edition/registry';
import { useBuilderChat, useHasFeature } from '@/features/auth/hooks';
import { completeIntake } from '@/features/projects/api';
import { queryKeys } from '@/lib/api/query-keys';
import { useSectionSelect } from '@/features/builder/use-section-select';
import { takePendingPrompt } from '@/features/onboarding/start-from-prompt';
import { useProject } from '@/features/projects/use-project';

/**
 * A new site starts from one message: the owner describes their business (on the landing page or here) and the AI
 * builds straight away (EXPERIENCE-PLAN U1.2). Once it starts (`data-intake-complete` refreshes the project), the
 * same chat carries on beside the preview in the builder, where the build is shown as it happens.
 */
export function Component() {
  const project = useProject();
  // MCP-FIRST-PLAN MF1.5: without the AI chat the description isn't sent here; it stays for the owner's own AI (MF2.3).
  const builderChat = useBuilderChat();
  // The landing page's description, sent as the first message (read once, so a reload doesn't send it twice).
  const [initialMessage] = useState(() => (builderChat ? takePendingPrompt(project.id) : null));
  const sessions = useCurrentSession(project.id);
  const select = useSectionSelect();
  const sessionId = sessions.current?.id ?? null;
  // CLONE-IMPORT-PLAN CN1.1: only accounts with the `clone` feature see "Or clone a website".
  const canClone = useHasFeature('clone');

  if (project.intakeCompletedAt) {
    return (
      <Navigate to={`/projects/${project.id}${sessionId ? `?chat=${sessionId}` : ''}`} replace />
    );
  }
  if (!builderChat) {
    return (
      <StartShell>
        <OpenBuilder projectId={project.id} />
      </StartShell>
    );
  }

  return (
    <StartShell>
      {sessions.isError ? (
        <div className="flex flex-1 items-center justify-center p-4">
          <InlineError message="This chat didn't load." onRetry={() => void sessions.refetch()} />
        </div>
      ) : sessionId ? (
        <Conversation
          key={sessionId}
          projectId={project.id}
          sessionId={sessionId}
          select={select}
          emptyState={
            <StartEmptyState
              projectId={project.id}
              clone={canClone ? { href: `/projects/${project.id}/clone` } : null}
            />
          }
          initialMessage={initialMessage}
        />
      ) : (
        <FullPageSpinner />
      )}
    </StartShell>
  );
}

/** MF1.5: a project started before the AI chat was switched off: it opens in the builder as it is. */
function OpenBuilder({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const open = useMutation({
    mutationFn: () => completeIntake(projectId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId), exact: true });
      void navigate(`/projects/${projectId}`, { replace: true });
    },
  });
  // MF9.3: no extra click. It opens by itself; the button stays for a retry.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    open.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="font-heading text-2xl font-bold tracking-tight">Your site is ready to build</p>
      <p className="max-w-md text-sm text-muted-foreground">
        Open the builder, then connect Claude, ChatGPT or Gemini to build it with your own AI.
      </p>
      <Button type="button" disabled={open.isPending} onClick={() => open.mutate()}>
        Open the builder
      </Button>
      {open.isError && <InlineError message="That didn't work. Please try again." />}
    </div>
  );
}

/** The new-project screen's frame: a card beside the sidebar (BU7) with the chat in the middle. */
export function StartShell({ children }: { children: ReactNode }) {
  return (
    <ShellCard className="overflow-hidden">
      <SidebarOpenButton className="absolute top-2.5 left-3 z-10" />
      <main className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <h1 className="sr-only">New project</h1>
        {children}
      </main>
    </ShellCard>
  );
}

/** One way to start besides describing the business: a page to open, or (before the project exists) an action that
 * makes it first. */
export type StartAction = { href: string } | { onClick: () => void; pending?: boolean };

export function StartEmptyState({
  projectId,
  clone = null,
}: {
  /** Null before the project exists (`/onboarding/new`). */
  projectId: string | null;
  /** CN1.1: the clone page, for accounts with the `clone` feature. */
  clone?: StartAction | null;
}) {
  // The edition's other ways to start (hosted: a template; MCP-FIRST-PLAN MF2.2: not while the AI chat is off).
  const startChoices = useStartChoices();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
      <div className="animate-pop">
        <AgentAvatar size="xl" />
      </div>
      <div className="animate-[rise_0.7s_var(--ease-spring)_0.1s_both]">
        <p className="font-heading text-2xl font-bold tracking-tight">
          Describe your business in a sentence
        </p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          What you do and where, in your own words. Or paste a link to your Instagram, Google Maps
          page or old website. Your project is ready in about a minute.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {startChoices.map((choice) => (
            <StartButton
              key={choice.id}
              action={{ href: choice.href(projectId) }}
              icon={choice.icon}
            >
              {choice.startLabel}
            </StartButton>
          ))}
          {clone && (
            <StartButton action={clone} icon={Copy}>
              Clone a website
            </StartButton>
          )}
        </div>
      </div>
    </div>
  );
}

function StartButton({
  action,
  icon: Icon,
  children,
}: {
  action: StartAction;
  icon: LucideIcon;
  children: ReactNode;
}) {
  if ('href' in action) {
    return (
      <Button asChild variant="outline" size="sm">
        <Link to={action.href}>
          <Icon aria-hidden data-icon="inline-start" />
          {children}
        </Link>
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" onClick={action.onClick} disabled={action.pending}>
      {action.pending ? (
        <LoaderCircle aria-hidden data-icon="inline-start" className="animate-spin" />
      ) : (
        <Icon aria-hidden data-icon="inline-start" />
      )}
      {children}
    </Button>
  );
}
