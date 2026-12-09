import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { create } from 'zustand';

/** EXPERIENCE-PLAN U4.4: the builder's tips, in the order they're shown. Only the first one not yet dismissed
 * is on screen, so tips never stack. */
export const COACH_MARK_ORDER = ['edit', 'publish'] as const;
export type CoachMarkId = (typeof COACH_MARK_ORDER)[number];

const storageKey = (id: string) => `orngpages-coachmark:${id}`;

function readDismissed(id: string): boolean {
  try {
    return localStorage.getItem(storageKey(id)) === '1';
  } catch {
    return false;
  }
}

function persistDismissed(id: string) {
  try {
    localStorage.setItem(storageKey(id), '1');
  } catch {
    // Storage unavailable; the mark will just show again next time.
  }
}

const useCoachMarks = create<{ dismissed: Set<string>; dismiss: (id: string) => void }>()(
  (set) => ({
    dismissed: new Set(COACH_MARK_ORDER.filter(readDismissed)),
    dismiss: (id) => {
      persistDismissed(id);
      set((state) => ({ dismissed: new Set([...state.dismissed, id]) }));
    },
  }),
);

/** The tip on screen now, if any. */
function useCurrentTip(): CoachMarkId | null {
  const dismissed = useCoachMarks((state) => state.dismissed);
  return COACH_MARK_ORDER.find((id) => !dismissed.has(id)) ?? null;
}

/** Dismisses a tip because the owner did what it suggested (e.g. opened Edit). */
export function completeCoachMark(id: CoachMarkId) {
  if (!useCoachMarks.getState().dismissed.has(id)) {
    useCoachMarks.getState().dismiss(id);
  }
}

interface CoachMarkProps {
  id: CoachMarkId;
  message: string;
  /** 'left' sits beside the trigger, for one whose space below is taken (the Publish tip over the chat header). */
  placement?: 'top' | 'bottom' | 'left';
  /** 'center' (default) centers the tip under its trigger; 'end' right-aligns it instead, so a trigger sitting
   * near the edge of a crowded bar doesn't overhang into a neighboring control (F6.5.2). 'start' left-aligns it,
   * for a trigger near the left edge. */
  align?: 'center' | 'end' | 'start';
  children: ReactNode;
}

/** A dismissible tip shown once per browser, anchored under/over its child (F6.5.2), one at a time (U4.4). */
export function CoachMark({
  id,
  message,
  placement = 'bottom',
  align = 'center',
  children,
}: CoachMarkProps) {
  const current = useCurrentTip();
  const dismiss = useCoachMarks((state) => state.dismiss);

  return (
    <div className="relative inline-flex">
      {children}
      {current === id && (
        <div
          className={`pointer-events-auto absolute z-40 flex w-56 animate-pop items-start gap-2 rounded-2xl bg-ink px-3.5 py-2.5 text-xs text-paper shadow-elevated ${
            placement === 'left'
              ? 'top-1/2 right-full mr-2 -translate-y-1/2'
              : `${placement === 'bottom' ? 'top-full mt-2' : 'bottom-full mb-2'} ${
                  align === 'end'
                    ? 'right-0'
                    : align === 'start'
                      ? 'left-0'
                      : 'left-1/2 -translate-x-1/2'
                }`
          }`}
        >
          <p className="flex-1">{message}</p>
          <button
            type="button"
            aria-label="Dismiss tip"
            onClick={() => dismiss(id)}
            className="shrink-0"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
