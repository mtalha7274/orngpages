import { PRODUCT_NAME } from '@repo/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useBuilderChat, useCurrentUser } from '@/features/auth/hooks';
import { saveOwnerRequest } from '@/features/mcp/api';
import { ConnectYourAi } from '@/features/mcp/ConnectYourAi';
import { REQUEST_PROMPT } from '@/features/mcp/prompts';
import { markMcpSetupSeen } from '@/features/mcp/setup-seen';
import { heldPrompt, resumeHeldPrompt } from '@/features/onboarding/start-from-prompt';
import { TerminalStart } from '@/features/terminal/TerminalStart';
import { StartShell } from './start';

/**
 * Right after sign-up (you, 2026-12-07): connect the AI you already use, or skip. Once connected, the words to paste
 * ask it to make the first project, which opens here by itself. A description typed on the landing page before
 * signing up waits here for the AI (saved to the account; it reads it with `read_messages`).
 */
export function Component() {
  const userId = useCurrentUser()?.id;
  const builderChat = useBuilderChat();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // Read once: building it by chatting takes it away.
  const [request] = useState(heldPrompt);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (userId) markMcpSetupSeen(userId);
  }, [userId]);
  useEffect(() => {
    if (request) void saveOwnerRequest(request).catch(() => undefined);
  }, [request]);

  const buildByChat = async () => {
    setStarting(true);
    void saveOwnerRequest(null).catch(() => undefined);
    void navigate((await resumeHeldPrompt(queryClient)) ?? '/onboarding/new');
  };

  return (
    <StartShell>
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">
          <h2 className="font-heading text-2xl font-semibold tracking-tight">
            Welcome to {PRODUCT_NAME}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {request
              ? 'Connect the AI you already use, and it builds what you asked for. Building with it is free.'
              : 'Connect the AI you already use, and it builds your site. Building with it is free.'}
          </p>
          {request && (
            <figure className="mt-5 animate-rise rounded-xl bg-muted/50 px-4 py-3">
              <figcaption className="text-xs text-muted-foreground">Your request</figcaption>
              <blockquote className="mt-1 line-clamp-3 text-sm">{request}</blockquote>
            </figure>
          )}
          {/* The same card as the builder's panel, not boxed again (you, 2026-12-07). */}
          <div className="-mx-4 mt-2">
            <ConnectYourAi prompt={request ? REQUEST_PROMPT : undefined} />
          </div>
          {/* OS5: on an install with the Terminal, Claude Code or Codex in the terminal here builds it instead. */}
          <div className="mt-4">
            <TerminalStart />
          </div>
          {/* One way out, not two (you, 2026-12-07): with a request and the chat on, building it by chatting;
           * otherwise skipping (New project offers the chat later). */}
          <div className="mt-5 text-center text-sm">
            {request && builderChat ? (
              <button
                type="button"
                disabled={starting}
                onClick={() => void buildByChat()}
                className="text-muted-foreground hover:text-foreground disabled:opacity-60"
              >
                Build it by chatting instead
              </button>
            ) : (
              <Link to="/projects" className="text-muted-foreground hover:text-foreground">
                Skip for now
              </Link>
            )}
          </div>
        </div>
      </div>
    </StartShell>
  );
}
