import { hostForClient } from '@repo/shared/mcp';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { saveOwnerRequest } from '@/features/mcp/api';
import { AppLogo } from '@/features/mcp/AppLogo';
import { afterConnectingText } from '@/features/mcp/HostGuide';
import { NEW_PROJECT_PROMPT, REQUEST_PROMPT } from '@/features/mcp/prompts';
import { SETUP_PATHS } from '@/features/onboarding/setup-paths';
import { SetupCard, SetupLink, SetupStep } from '@/features/onboarding/SetupStep';
import { resumeHeldPrompt } from '@/features/onboarding/start-from-prompt';
import { useSetupContext } from '@/features/onboarding/use-setup';

/** Where a chat with each of the web apps starts. */
const CHATS: Record<string, string> = {
  claude: 'https://claude.ai/new',
  chatgpt: 'https://chatgpt.com/',
  gemini: 'https://gemini.google.com/app',
};

/**
 * The last step after sign-up: the words that start the build. The project the AI makes opens here by itself
 * (`useOpenCreatedProject`). With a description waiting and our AI chat on, it can be built by chatting instead.
 */
export function Component() {
  const { setup } = useSetupContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const { apps, request } = setup;
  const app = apps.length === 1 ? apps[0]! : 'your AI';
  const host = apps.length === 1 ? hostForClient(app) : null;
  const first = afterConnectingText(host);
  const chat = CHATS[host?.id ?? ''];
  const canChat = Boolean(request) && setup.builderChat;

  // Everything was skipped, and nothing waits to be built.
  if (apps.length === 0 && !canChat && !starting) return <Navigate to="/projects" replace />;

  const buildByChat = async () => {
    setStarting(true);
    void saveOwnerRequest(null).catch(() => undefined);
    void navigate((await resumeHeldPrompt(queryClient)) ?? '/onboarding/new');
  };

  const back = { label: 'Back', to: setup.hasSupabase ? SETUP_PATHS.supabase : SETUP_PATHS.ai };
  const skip = { label: 'Go to my projects', to: '/projects' };
  if (apps.length === 0) {
    return (
      <SetupStep
        link={<SetupLink />}
        title="Start building"
        line="Your request is ready."
        back={back}
        skip={skip}
      >
        <SetupCard>
          <blockquote className="line-clamp-4 text-[1.0625rem] leading-relaxed">
            {request}
          </blockquote>
          <Button
            type="button"
            size="lg"
            className="w-full"
            disabled={starting}
            onClick={() => void buildByChat()}
          >
            {starting && <Loader2 aria-hidden className="animate-spin" />}
            Build it by chatting
          </Button>
        </SetupCard>
      </SetupStep>
    );
  }

  const message = request ? REQUEST_PROMPT : NEW_PROJECT_PROMPT;
  return (
    <SetupStep
      link={
        <SetupLink
          done
          logo={
            <AppLogo
              host={hostForClient(apps[0]!) ?? { id: 'generic', name: apps[0]! }}
              className="size-8"
            />
          }
        />
      }
      title="Start building"
      line={`Paste this into ${app}. Your project opens here.`}
      back={back}
      skip={skip}
    >
      <SetupCard>
        <blockquote className="rounded-2xl rounded-br-md bg-mist px-5 py-4 text-[1.0625rem] leading-relaxed">
          {message}
        </blockquote>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <CopyButton
            value={message}
            label="Copy message"
            variant="default"
            size="lg"
            className="sm:flex-1"
          />
          {chat && (
            <Button asChild variant="outline" size="lg" className="sm:flex-1">
              <a href={chat} target="_blank" rel="noreferrer">
                Open {app} <ArrowUpRight aria-hidden />
              </a>
            </Button>
          )}
        </div>
        {first && <p className="text-[0.9375rem] text-pretty text-muted-foreground">{first}</p>}
        <output className="flex items-center gap-2 border-t border-border pt-5 text-[0.9375rem] text-muted-foreground">
          <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
          Waiting for your project…
        </output>
      </SetupCard>
      {canChat && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={starting}
          onClick={() => void buildByChat()}
        >
          Build it by chatting instead
        </Button>
      )}
    </SetupStep>
  );
}
