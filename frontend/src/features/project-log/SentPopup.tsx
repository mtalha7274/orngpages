import { PRODUCT_NAME } from '@repo/shared';
import { useSyncExternalStore } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/**
 * YOUR-AI-PLAN YA4: no AI app lets us start a turn in it, so after a message is sent a popup gives the owner the line
 * to paste into their AI. "Don't show this again" is kept per account in this browser (YA0.9); the panel's menu
 * turns it back on (YA4.2).
 */
const key = (userId: string) => `your-ai-popup-off:${userId}`;
const listeners = new Set<() => void>();

export function sentPopupOff(userId: string): boolean {
  try {
    return localStorage.getItem(key(userId)) === '1';
  } catch {
    return false;
  }
}

export function setSentPopupOff(userId: string, off: boolean): void {
  try {
    if (off) localStorage.setItem(key(userId), '1');
    else localStorage.removeItem(key(userId));
  } catch {
    // Private mode: the popup shows again next time, and the checkbox is one click.
  }
  for (const listener of listeners) listener();
}

/** Whether the popup is off for this person, kept in step across the panel's menu and the popup. */
export function useSentPopupOff(userId: string | undefined): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (userId ? sentPopupOff(userId) : false),
  );
}

/** The line the owner pastes into their AI: what to read, and for which project. */
export function instructionText(projectName: string): string {
  return `Check my ${PRODUCT_NAME} messages for "${projectName}" and do what I asked.`;
}

/**
 * YA4.1: when the popup is skipped: no AI connected (the connect card is on top and says it reads this first), or one
 * at work on the project now (it sees the unread count in its next step, MF 5.4).
 */
export function skipSentPopup({
  connected,
  working,
  off,
}: {
  connected: boolean;
  working: boolean;
  off: boolean;
}): boolean {
  return off || !connected || working;
}

export function SentPopup({
  open,
  onOpenChange,
  userId,
  projectName,
  app,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  projectName: string;
  /** The app the owner last used here; null with several. */
  app: string | null;
}) {
  const off = useSentPopupOff(userId);
  const instruction = instructionText(projectName);
  const name = app ?? 'your AI';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        // Copy first: the one thing to do here.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)
            ?.querySelector<HTMLButtonElement>('[data-copy-instruction] button')
            ?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Tell {name} to read your message</DialogTitle>
          <DialogDescription>
            Your AI reads new messages the next time it works on your site. To start now, paste this
            into {name}:
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-2 rounded-lg border bg-mist/50 p-3">
          <code className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap">
            {instruction}
          </code>
          <span data-copy-instruction>
            <CopyButton value={instruction} label="Copy" size="sm" />
          </span>
        </div>
        <DialogFooter className="sm:justify-between">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={off}
              onChange={(event) => setSentPopupOff(userId, event.target.checked)}
            />
            Don&apos;t show this again
          </label>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
