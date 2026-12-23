import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { Button } from '@/components/ui/button';
import { saveOwnerRequest } from '@/features/mcp/api';
import { CopyBlock } from '@/features/mcp/HostSteps';
import { NEW_PROJECT_PROMPT, REQUEST_PROMPT } from '@/features/mcp/prompts';
import { SetupShell, SetupSkip } from '@/features/onboarding/SetupShell';
import { resumeHeldPrompt } from '@/features/onboarding/start-from-prompt';
import { useSetup } from '@/features/onboarding/use-setup';

/**
 * The last step after sign-up: the words that start the build. The project the AI makes opens here by itself
 * (`useOpenCreatedProject`). With a description waiting and our AI chat on, it can be built by chatting instead.
 */
export function Component() {
  const setup = useSetup();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const { apps, request } = setup;
  const app = apps.length === 1 ? apps[0]! : 'your AI';
  const canChat = Boolean(request) && setup.builderChat;

  if (!setup.ready) return <FullPageSpinner />;
  // Everything was skipped, and nothing waits to be built.
  if (apps.length === 0 && !canChat && !starting) return <Navigate to="/projects" replace />;

  const buildByChat = async () => {
    setStarting(true);
    void saveOwnerRequest(null).catch(() => undefined);
    void navigate((await resumeHeldPrompt(queryClient)) ?? '/onboarding/new');
  };

  if (apps.length === 0) {
    return (
      <SetupShell
        setup={setup}
        step="start"
        title="Start building"
        description="Your request is ready to build in the chat."
      >
        <blockquote className="mt-5 line-clamp-3 rounded-xl bg-muted/50 px-4 py-3 text-sm">
          {request}
        </blockquote>
        <Button
          type="button"
          className="mt-5 w-full"
          disabled={starting}
          onClick={() => void buildByChat()}
        >
          {starting && <Loader2 aria-hidden className="animate-spin" />}
          Build it by chatting
        </Button>
        <SetupSkip to="/projects" label="Go to my projects" />
      </SetupShell>
    );
  }

  return (
    <SetupShell
      setup={setup}
      step="start"
      title="Start building"
      description={`Paste this into ${app}. It makes your project, and the project opens here by itself.`}
    >
      <div className="mt-4">
        <CopyBlock
          text={request ? REQUEST_PROMPT : NEW_PROJECT_PROMPT}
          label="Copy the message"
          mono={false}
        />
      </div>
      <output className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
        Waiting for {app} to make your project…
      </output>
      {canChat && (
        <Button
          type="button"
          variant="outline"
          className="mt-5 w-full"
          disabled={starting}
          onClick={() => void buildByChat()}
        >
          Build it by chatting instead
        </Button>
      )}
      <SetupSkip to="/projects" label="Go to my projects" />
    </SetupShell>
  );
}
