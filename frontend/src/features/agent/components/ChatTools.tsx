import { Check, Copy, SquarePen } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { useBuilderChat } from '@/features/auth/hooks';
import { isDev } from '@/lib/env';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { chatTranscript } from '../chat-transcript';
import type { useCurrentSession } from '../use-sessions';

/**
 * PRODUCT-REVIEW §1: one conversation per project. "Start fresh" puts the open chat away (archived, never deleted)
 * and opens a new one; the project, its saved facts and its changes are untouched. Owners used to get a list of
 * chats with New chat, rename and archive, which a pool cleaner never needed.
 */
export function StartFreshButton({ sessions }: { sessions: ReturnType<typeof useCurrentSession> }) {
  const [confirming, setConfirming] = useState(false);
  const { current } = sessions;
  const busy = Boolean(current?.hasRunning || current?.hasQueued) || sessions.creating;
  const startFresh = async () => {
    const previous = current;
    await sessions.startNewChat();
    if (previous) {
      await sessions.archive(previous.id, true);
    }
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="size-7 shrink-0"
        aria-label="Start a fresh chat"
        title={busy ? 'Available once the AI has finished' : 'Start a fresh chat'}
        disabled={busy || !current}
        onClick={() => setConfirming(true)}
      >
        <SquarePen aria-hidden className="size-4" />
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Start a fresh chat?"
        description="Your project stays exactly as it is. The AI still knows your business; it just starts this conversation over."
        confirmLabel="Start fresh"
        onConfirm={startFresh}
      />
    </>
  );
}

/** Development only: copies the whole chat (every message, step and tool call) as Markdown, for analysis. */
function CopyChatButton({ sessions }: { sessions: ReturnType<typeof useCurrentSession> }) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied'>('idle');
  const { current } = sessions;
  const copy = async () => {
    if (!current) {
      return;
    }
    setState('copying');
    try {
      const text = await chatTranscript(current.projectId, current.id, current.title ?? '');
      await navigator.clipboard.writeText(text);
      setState('copied');
      setTimeout(() => setState('idle'), 1_500);
    } catch {
      setState('idle');
      toast.error("The chat didn't copy.");
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="size-7 shrink-0"
      aria-label="Copy the whole chat (development)"
      title="Copy the whole chat (development)"
      disabled={!current || state === 'copying'}
      onClick={() => void copy()}
    >
      {state === 'copied' ? (
        <Check aria-hidden className="size-4" />
      ) : (
        <Copy aria-hidden className="size-4" />
      )}
    </Button>
  );
}

/** The chat's one tool: in the top bar above the chat, or a slim row above it on phones. (The credits are in the
 * account menu.) */
export function ChatTools({
  sessions,
  className,
}: {
  sessions: ReturnType<typeof useCurrentSession>;
  className?: string;
}) {
  // MCP-FIRST-PLAN MF1: no chat to copy or start afresh with the AI chat off.
  const builderChat = useBuilderChat();
  if (!builderChat) return null;
  return (
    <div className={cn('flex shrink-0 items-center gap-1', className)}>
      {isDev && <CopyChatButton sessions={sessions} />}
      <StartFreshButton sessions={sessions} />
    </div>
  );
}
