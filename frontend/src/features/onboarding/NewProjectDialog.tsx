import { hostForClient } from '@repo/shared/mcp';
import { type MouseEvent, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { create } from 'zustand';
import { Bot, ChevronRight, Loader2, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useBuilderChat, useHasFeature, useHasTerminal } from '@/features/auth/hooks';
import { useMcpConnections } from '@/features/mcp/api';
import { AppLogo } from '@/features/mcp/AppLogo';
import { CopyBlock } from '@/features/mcp/HostSteps';
import { NEW_PROJECT_PROMPT } from '@/features/mcp/prompts';
import { TerminalStart } from '@/features/terminal/TerminalStart';

export { NEW_PROJECT_PROMPT };

const useNewProjectDialogStore = create<{ open: boolean; setOpen: (open: boolean) => void }>(
  (set) => ({ open: false, setOpen: (open) => set({ open }) }),
);

/** The popup opens for owners who can connect their own AI: with the AI chat off it's the only way to build, and
 * with it on the popup offers both (you, 2026-12-07). Without either, the link just goes to the new project page.
 * An install with the Terminal (OS5) offers it there too. */
function useShowsPopup(): boolean {
  const builderChat = useBuilderChat();
  const ownAi = useHasFeature('mcp');
  const terminal = useHasTerminal();
  return !builderChat || ownAi || terminal;
}

/**
 * MCP-FIRST-PLAN MF9.3: "New project" opens this popup instead of a page when the owner can build with their own AI.
 * Returns the links' click handler; otherwise it does nothing, so the link goes to `/onboarding/new` as before.
 */
export function useNewProjectClick(): (event: MouseEvent) => void {
  const shows = useShowsPopup();
  const setOpen = useNewProjectDialogStore((state) => state.setOpen);
  return (event) => {
    if (!shows) return;
    event.preventDefault();
    setOpen(true);
  };
}

/** The same, for places that navigate in code (the search dialog): true when the popup opened instead. */
export function useOpenNewProject(): () => boolean {
  const shows = useShowsPopup();
  const setOpen = useNewProjectDialogStore((state) => state.setOpen);
  return () => {
    if (!shows) return false;
    setOpen(true);
    return true;
  };
}

/**
 * The popup, mounted once in the app shell (you, 2026-12-07: clean). With an AI connected: the words to paste into
 * it, and the project opens here once it's made (MF3.8). Without one: a way to connect it. Below, with the AI chat
 * on, "Continue with chat" (the usual new project page); with it off, an empty project.
 */
export function NewProjectDialog() {
  const { open, setOpen } = useNewProjectDialogStore();
  const navigate = useNavigate();
  const builderChat = useBuilderChat();
  // A project the AI made opens by itself (MF3.8): the popup goes with the page it was opened on.
  const { pathname } = useLocation();
  // `pathname` is the point: a new page closes the popup.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  useEffect(() => setOpen(false), [pathname, setOpen]);
  const connections = useMcpConnections(open);
  const writers = (connections.data?.connections ?? []).filter((connection) =>
    connection.scopes.some((scope) => scope.id === 'projects:write'),
  );
  const names = [...new Set(writers.map((connection) => connection.appName))];
  const connected = writers.length > 0;
  // Until the apps are known, neither answer: no flash of "Connect your AI".
  const checking = connections.isPending;
  const startHere = () => {
    setOpen(false);
    void navigate('/onboarding/new');
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="gap-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription className="sr-only">
            Ask your own AI to make it{builderChat ? ', or continue with our AI chat' : ''}.
          </DialogDescription>
        </DialogHeader>

        {checking ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="size-4 animate-spin" /> Checking your connected AI…
          </p>
        ) : connected ? (
          <div className="flex flex-col gap-2.5">
            <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
              <span className="flex items-center gap-1">
                {names.map((name) => (
                  <span key={name} title={name} className="flex">
                    <AppLogo
                      host={hostForClient(name) ?? { id: 'generic', name }}
                      className="size-4"
                    />
                  </span>
                ))}
              </span>
              Paste this into your AI:
            </p>
            <CopyBlock text={NEW_PROJECT_PROMPT} label="Copy the message" mono={false} />
            <p className="text-xs text-muted-foreground">
              It makes the project, and the project opens here by itself.
            </p>
          </div>
        ) : (
          <Link
            to="/onboarding/connect"
            onClick={() => setOpen(false)}
            className="group flex items-center gap-3 rounded-xl border border-separator px-4 py-3 transition-colors hover:bg-muted/60"
          >
            <Bot aria-hidden className="size-5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Connect your AI</span>
              <span className="block text-xs text-muted-foreground">
                ChatGPT, Claude or Gemini. It builds the project for you.
              </span>
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            />
          </Link>
        )}

        <TerminalStart onStarted={() => setOpen(false)} />

        {builderChat ? (
          <>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-separator" />
              or
              <span className="h-px flex-1 bg-separator" />
            </div>
            <Button type="button" variant="outline" className="w-full" onClick={startHere}>
              <MessageSquare data-icon="inline-start" />
              Continue with chat
            </Button>
          </>
        ) : (
          <button
            type="button"
            onClick={startHere}
            className="self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Start an empty project instead
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
}
