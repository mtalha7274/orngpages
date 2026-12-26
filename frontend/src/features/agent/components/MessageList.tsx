import type { AgentUIMessage } from '@repo/shared/agent';
import type { ChatStatus } from 'ai';
import { ArrowDown, LoaderCircle } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AgentWorking } from '@/components/agent/AgentWorking';
import { Button } from '@/components/ui/button';
import { liveStatusText, useBuildStatusLog } from '../build-status';
import { useChatLocation } from '../chat-location';
import { dayKey, formatDaySeparator } from '../format-time';
import { hasVisibleContent, type MessageActions, MessageView } from './MessageView';

interface MessageListProps extends MessageActions {
  messages: AgentUIMessage[];
  status: ChatStatus;
  hasOlderMessages: boolean;
  isLoadingOlder: boolean;
  onLoadOlder: () => void;
}

const NEAR_BOTTOM_PX = 80;

function textOf(message: AgentUIMessage): string {
  return message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
}

/** The conversation (A8.3.6): stick-to-bottom with "Jump to latest", day separators, a polite live region for
 * finished replies, and the AI's working indicator until her first words arrive. */
export function MessageList({
  messages,
  status,
  hasOlderMessages,
  isLoadingOlder,
  onLoadOlder,
  ...actions
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [stickToBottom, setStickToBottom] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const previousScrollHeight = useRef(0);
  const previousFirstId = useRef<string | null>(null);
  const previousStatus = useRef(status);

  const active = status === 'submitted' || status === 'streaming';
  const last = messages.at(-1);
  const streamingId = active && last?.role === 'assistant' ? last.id : null;
  const showWorking =
    active &&
    (!last || last.role === 'user' || (last.role === 'assistant' && !hasVisibleContent(last)));
  // J9: the run's own phase, when it has said one, instead of a generic "Thinking…".
  const location = useChatLocation();
  const statusText = liveStatusText(
    useBuildStatusLog(location?.projectId ?? '', location?.sessionId ?? null).at(-1),
  );
  const latestAssistantId =
    messages.findLast((message) => message.role === 'assistant')?.id ?? null;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || messages.length === 0) {
      return;
    }
    if (stickToBottom) {
      el.scrollTop = el.scrollHeight;
    } else if (messages[0]!.id !== previousFirstId.current) {
      // Older messages came in at the top: what's on screen stays put. A reply growing at the bottom moves nothing.
      el.scrollTop += el.scrollHeight - previousScrollHeight.current;
    }
    previousScrollHeight.current = el.scrollHeight;
    previousFirstId.current = messages[0]!.id;
  }, [messages, stickToBottom]);

  // Announce a reply once it's finished, not every streamed word.
  useEffect(() => {
    const wasActive =
      previousStatus.current === 'submitted' || previousStatus.current === 'streaming';
    if (wasActive && !active && last?.role === 'assistant') {
      setAnnouncement(textOf(last));
    }
    previousStatus.current = status;
  }, [status, active, last]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) {
      setStickToBottom(el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX);
    }
  };

  const jumpToLatest = () => {
    setStickToBottom(true);
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="log"
        aria-label="Conversation with the AI"
        className="flex-1 overflow-y-auto px-4 py-3"
      >
        {hasOlderMessages && (
          <div className="flex justify-center pb-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoadingOlder}
              onClick={onLoadOlder}
            >
              {isLoadingOlder && <LoaderCircle aria-hidden className="size-3.5 animate-spin" />}
              Load earlier messages
            </Button>
          </div>
        )}
        <div className="flex flex-col gap-5">
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const next = messages[index + 1];
            const createdAt = message.metadata?.createdAt ?? '';
            const showSeparator =
              createdAt &&
              (!previous ||
                dayKey(previous.metadata?.createdAt ?? createdAt) !== dayKey(createdAt));
            return (
              <div key={message.id} className="flex flex-col gap-4">
                {showSeparator && (
                  <div className="flex items-center justify-center">
                    <span className="rounded-full bg-mist px-3 py-0.5 text-xs font-medium text-muted-foreground">
                      {formatDaySeparator(createdAt)}
                    </span>
                  </div>
                )}
                <MessageView
                  message={message}
                  streaming={message.id === streamingId}
                  isLatest={message.id === latestAssistantId}
                  nextUserText={next?.role === 'user' ? textOf(next) : null}
                  {...actions}
                />
              </div>
            );
          })}
          {showWorking && <AgentWorking label={statusText} />}
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {!stickToBottom && (
        <Button
          type="button"
          variant="secondary"
          size="icon"
          aria-label="Jump to latest"
          onClick={jumpToLatest}
          className="absolute right-3 bottom-3 size-8 rounded-full shadow-md"
        >
          <ArrowDown aria-hidden className="size-4" />
        </Button>
      )}
    </div>
  );
}
