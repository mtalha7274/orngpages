import type { AgentUIMessage } from '@repo/shared/agent';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { liveStatusText, useBuildStatusLog } from '../build-status';
import { useChatLocation } from '../chat-location';
import { planProgress } from './MessageView';

/**
 * CHAT-PANEL-PLAN CP1.2: while a planned build runs and its plan card is scrolled out of view, one opaque line above
 * the message field says where the build is ("Step 3 of 10 · Setting up the shop"). It never covers the
 * conversation; tapping it scrolls back to the card. Hidden while the card is on screen.
 */
export function PlanProgressSlot({
  messages,
  active,
}: {
  messages: AgentUIMessage[];
  active: boolean;
}) {
  const last = messages.at(-1);
  const progress = active && last?.role === 'assistant' ? planProgress(last) : null;
  const step = progress?.step;
  // BUILDER-ENHANCEMENTS J9: the build's phase in code's words when it has one, before the step's own label.
  const location = useChatLocation();
  const phase = liveStatusText(
    useBuildStatusLog(location?.projectId ?? '', location?.sessionId ?? null).at(-1),
  );
  // Starts false: no card found means the line is the only sign of progress.
  const [cardInView, setCardInView] = useState(false);

  useEffect(() => {
    const card = step ? document.querySelector('[data-plan-card="live"]') : null;
    if (!card) {
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) =>
      setCardInView(entry?.isIntersecting ?? false),
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [step]);

  if (!progress || cardInView) {
    return null;
  }
  return (
    <button
      type="button"
      onClick={() =>
        document
          .querySelector('[data-plan-card="live"]')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      className="mx-3 mb-2 flex animate-pop items-center gap-2 rounded-xl bg-card px-3 py-2 text-left text-[13px] ring-1 ring-border"
    >
      <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">
        Step {Math.min(progress.done + 1, progress.total)} of {progress.total}
        <span className="text-muted-foreground"> · {phase ?? progress.live ?? progress.step}</span>
      </span>
    </button>
  );
}
