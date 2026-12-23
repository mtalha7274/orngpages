import { useEffect } from 'react';
import { useCurrentUser } from '@/features/auth/hooks';
import { saveOwnerRequest } from '@/features/mcp/api';
import { ConnectYourAi } from '@/features/mcp/ConnectYourAi';
import { markMcpSetupSeen } from '@/features/mcp/setup-seen';
import { SetupContinue, SetupShell, SetupSkip } from '@/features/onboarding/SetupShell';
import { useSetup } from '@/features/onboarding/use-setup';
import { TerminalStart } from '@/features/terminal/TerminalStart';

/**
 * Right after sign-up (you, 2026-12-07; in steps since 2026-12-23): connect the AI you already use, or skip. A
 * description typed on the landing page before signing up waits here for the AI (saved to the account; it reads it with
 * `read_messages`).
 */
export function Component() {
  const userId = useCurrentUser()?.id;
  const setup = useSetup();
  const { request, builderChat } = setup;
  useEffect(() => {
    if (userId) markMcpSetupSeen(userId);
  }, [userId]);
  useEffect(() => {
    if (request) void saveOwnerRequest(request).catch(() => undefined);
  }, [request]);

  return (
    <SetupShell
      setup={setup}
      step="ai"
      title="Connect your AI"
      description={
        setup.apps.length > 0
          ? 'That’s done. You can connect more apps any time from your account.'
          : 'Pick the AI you already use and follow its steps. This page shows when it’s connected.'
      }
      why={
        builderChat
          ? 'Your AI builds and changes your site when you ask it to, and you watch it happen here. Building with it is free.'
          : 'Your AI is what builds your site: you ask it, and you watch the changes happen here. Building with it is free.'
      }
    >
      {request && (
        <figure className="mt-5 rounded-xl border border-separator px-4 py-3">
          <figcaption className="text-xs text-muted-foreground">
            Your request, saved for your AI
          </figcaption>
          <blockquote className="mt-1 line-clamp-3 text-sm">{request}</blockquote>
        </figure>
      )}
      {/* The same card as the builder's panel, not boxed again (you, 2026-12-07). */}
      <div className="-mx-4 mt-1">
        <ConnectYourAi />
      </div>
      {setup.apps.length > 0 ? (
        <SetupContinue to={setup.afterAi} />
      ) : (
        <>
          {/* OS5: on an install with the Terminal, Claude Code or Codex in the terminal here builds it instead. */}
          <div className="mt-4 empty:hidden">
            <TerminalStart />
          </div>
          <SetupSkip to={setup.afterAi} label="Skip for now">
            {builderChat
              ? 'You can still build by chatting here, and connect your AI later.'
              : 'You can connect it later from any project. Nothing gets built until then.'}
          </SetupSkip>
        </>
      )}
    </SetupShell>
  );
}
