import { integrationPath } from '@/features/integrations/paths';
import type { Project } from '@repo/shared';
import type { ProjectBackendState } from '@repo/shared/backend';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { backendQuery } from '@/features/backend/api';
import {
  ChooseProject,
  ConnectCard,
  ConnectIntro,
  Starting,
} from '@/features/backend/ConnectSteps';
import { projectQuery } from '@/features/projects/api';
import { isApiError } from '@/lib/api/errors';

/** What the owner pastes to their AI when it can't tell by itself. */
const TELL_AI = 'My backend is connected.';
const TELL_AI_TO_BUILD = 'My Supabase account is connected. Set up the backend.';

/**
 * EXTERNAL-BACKEND-PLAN EB5.1: the page an owner's AI sends them to. The link holds no token: it works only for the
 * project's owner, signed in, so one that reaches someone else connects nothing. They approve their Supabase account
 * and go back to the chat: their AI makes the Supabase project (EB6.12), unless they want to choose one.
 */
export function Component() {
  const [params] = useSearchParams();
  const projectId = params.get('project') ?? '';
  const project = useQuery({ ...projectQuery(projectId), enabled: projectId !== '' });
  const state = useQuery({ ...backendQuery(projectId), enabled: project.isSuccess });

  if (!projectId) {
    return (
      <ConnectCard step="link">
        <Notice title="This link isn’t complete">
          Ask your AI for the link again, or open your project and choose Supabase.
        </Notice>
      </ConnectCard>
    );
  }
  if (project.isError) {
    const { error } = project;
    return isApiError(error) && (error.status === 403 || error.status === 404) ? (
      <ConnectCard step="not-yours">
        <NotYours />
      </ConnectCard>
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

/** One card for every step: what's inside changes, the card stays put (EB6.15). */
const inCard = (step: string, inside: ReactNode) => <ConnectCard step={step}>{inside}</ConnectCard>;

function Step({ project, state }: { project: Project; state: ProjectBackendState }) {
  const [choosing, setChoosing] = useState(false);
  const { backend, connections } = state;
  if (!state.canManage) return inCard('not-yours', <NotYours />);
  if (backend?.status === 'starting') return inCard('starting', <Starting name={backend.name} />);
  if (backend?.status === 'ready') {
    return inCard('ready', <Ready project={project} name={backend.name} />);
  }
  if (backend?.status === 'revoked') {
    return inCard('intro', <ConnectIntro project={project} returnTo="ai" />);
  }
  if (backend) {
    return inCard(
      'look',
      <Notice
        title="Your backend needs a look"
        action={
          <Button asChild>
            <Link to={integrationPath(project.id, 'supabase')}>Open the Supabase page</Link>
          </Button>
        }
      >
        {backend.name} is connected, but it isn’t running right now.
      </Notice>,
    );
  }
  if (!state.available) {
    return inCard(
      'unavailable',
      <Notice title="Not available">Supabase can’t be connected to this project.</Notice>,
    );
  }
  if (state.blocked) {
    return inCard('blocked', <Notice title="Not possible here">{state.blocked}</Notice>);
  }
  if (!connections.some((row) => row.status === 'ok')) {
    return inCard('intro', <ConnectIntro project={project} returnTo="ai" />);
  }
  return choosing
    ? inCard('choose', <ChooseProject project={project} returnTo="ai" connections={connections} />)
    : inCard('approved', <Approved onChoose={() => setChoosing(true)} />);
}

/** The owner's part is done. */
function Approved({ onChoose }: { onChoose: () => void }) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="flex items-center gap-1.5 text-base font-semibold tracking-tight">
          <Check aria-hidden className="size-4 text-success" /> Supabase is connected
        </p>
        <p className="text-[15px] text-pretty text-muted-foreground">
          Go back to your AI. It sets up the database, sign-in and the rest for you.
        </p>
      </div>
      <TellAi words={TELL_AI_TO_BUILD} />
      <Button type="button" variant="outline" size="sm" onClick={onChoose}>
        Choose the Supabase project myself
      </Button>
    </>
  );
}

function TellAi({ words }: { words: string }) {
  return (
    <div className="flex w-full items-center gap-2 rounded-xl bg-foreground/[0.04] py-1.5 pr-1.5 pl-4 text-left">
      <span className="min-w-0 flex-1 text-sm text-pretty">{words}</span>
      <CopyButton value={words} />
    </div>
  );
}

function Ready({ project, name }: { project: Project; name: string }) {
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="flex items-center gap-1.5 text-base font-semibold tracking-tight">
          <Check aria-hidden className="size-4 text-success" /> Your backend is ready
        </p>
        <p className="text-[15px] text-pretty text-muted-foreground">
          {project.name} now uses {name}. Go back to your AI and tell it to carry on.
        </p>
      </div>
      <TellAi words={TELL_AI} />
      <Button asChild variant="outline" size="sm">
        <Link to={integrationPath(project.id, 'supabase')}>See the Supabase page</Link>
      </Button>
    </>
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
    <>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-base font-semibold tracking-tight">{title}</h1>
        <p className="text-[15px] text-pretty text-muted-foreground">{children}</p>
      </div>
      {action}
    </>
  );
}
