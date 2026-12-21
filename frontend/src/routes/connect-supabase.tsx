import type { Project } from '@repo/shared';
import type { ProjectBackendState } from '@repo/shared/backend';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { backendQuery } from '@/features/backend/api';
import { Card, ChooseProject, ConnectIntro, Starting } from '@/features/backend/ConnectSteps';
import { projectQuery } from '@/features/projects/api';
import { isApiError } from '@/lib/api/errors';

/** What the owner pastes to their AI when it can't tell by itself. */
const TELL_AI = 'My backend is connected.';

/**
 * EXTERNAL-BACKEND-PLAN EB5.1: the page an owner's AI sends them to. The link holds no token: it works only for the
 * project's owner, signed in, so one that reaches someone else connects nothing. The same steps as the Backend page,
 * and at the end the way back to the chat.
 */
export function Component() {
  const [params] = useSearchParams();
  const projectId = params.get('project') ?? '';
  const project = useQuery({ ...projectQuery(projectId), enabled: projectId !== '' });
  const state = useQuery({ ...backendQuery(projectId), enabled: project.isSuccess });

  if (!projectId) {
    return (
      <Notice title="This link isn’t complete">
        Ask your AI for the link again, or open your project and choose Backend.
      </Notice>
    );
  }
  if (project.isError) {
    const { error } = project;
    return isApiError(error) && (error.status === 403 || error.status === 404) ? (
      <NotYours />
    ) : (
      <InlineError message="Your project didn’t load." onRetry={() => void project.refetch()} />
    );
  }
  if (state.isError) {
    return <InlineError message="This didn’t load." onRetry={() => void state.refetch()} />;
  }
  if (!project.data || !state.data) return <FullPageSpinner />;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col pt-6 pb-16">
      <p className="px-6 text-center text-sm text-muted-foreground">
        For your project <span className="font-medium text-foreground">{project.data.name}</span>
      </p>
      <Step project={project.data} state={state.data} />
    </div>
  );
}

function Step({ project, state }: { project: Project; state: ProjectBackendState }) {
  const { backend, connections } = state;
  if (!state.canManage) return <NotYours />;
  if (backend?.status === 'starting') return <Starting name={backend.name} />;
  if (backend?.status === 'ready') return <Ready project={project} name={backend.name} />;
  if (backend?.status === 'revoked') return <ConnectIntro project={project} returnTo="ai" />;
  if (backend) {
    return (
      <Notice
        title="Your backend needs a look"
        action={
          <Button asChild>
            <Link to={`/projects/${project.id}/backend`}>Open the Backend page</Link>
          </Button>
        }
      >
        {backend.name} is connected, but it isn’t running right now.
      </Notice>
    );
  }
  if (!state.available) {
    return <Notice title="Not available">Supabase can’t be connected to this project.</Notice>;
  }
  if (state.blocked) return <Notice title="Not possible here">{state.blocked}</Notice>;
  return connections.some((row) => row.status === 'ok') ? (
    <ChooseProject project={project} returnTo="ai" connections={connections} />
  ) : (
    <ConnectIntro project={project} returnTo="ai" />
  );
}

function Ready({ project, name }: { project: Project; name: string }) {
  return (
    <Card>
      <div className="flex flex-col gap-1.5">
        <p className="flex items-center justify-center gap-1.5 text-base font-semibold tracking-tight">
          <Check aria-hidden className="size-4 text-success" /> Your backend is ready
        </p>
        <p className="text-[15px] text-pretty text-muted-foreground">
          {project.name} now uses {name}. Go back to your AI and tell it to carry on.
        </p>
      </div>
      <div className="flex w-full max-w-sm items-center gap-2 rounded-xl bg-foreground/[0.04] py-1.5 pr-1.5 pl-4 text-left">
        <span className="min-w-0 flex-1 truncate text-sm">{TELL_AI}</span>
        <CopyButton value={TELL_AI} />
      </div>
      <Button asChild variant="ghost" size="sm">
        <Link to={`/projects/${project.id}/backend`}>See the Backend page</Link>
      </Button>
    </Card>
  );
}

function NotYours() {
  return (
    <Notice
      title="This is for the project’s owner"
      action={
        <Button asChild variant="outline">
          <Link to="/projects">Your projects</Link>
        </Button>
      }
    >
      Sign in with the account that owns this project, then open the link again.
    </Notice>
  );
}

function Notice({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-base font-semibold tracking-tight">{title}</h1>
        <p className="text-[15px] text-pretty text-muted-foreground">{children}</p>
      </div>
      {action}
    </Card>
  );
}
