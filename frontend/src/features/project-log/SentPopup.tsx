import { PRODUCT_NAME } from '@repo/shared';
import { Clock, Zap } from 'lucide-react';
import { type ReactNode, useSyncExternalStore } from 'react';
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
 * YOUR-AI-PLAN YA4: no AI app lets us start a turn in it, so after a message is sent a popup says it's sent and gives
 * the two ways on: wait for the AI to pick it up, or paste the line into it now (you, 2026-12-17). "Don't show this
 * again" is kept per account in this browser (YA0.9); the panel's menu turns it back on (YA4.2).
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
 * YA4.1: the popup is skipped with no AI connected (the connect card is on top and says it reads this first). With
 * one at work it shows, saying it picks the message up in its next step (you, 2026-12-17).
 */
export function skipSentPopup({ connected, off }: { connected: boolean; off: boolean }): boolean {
  return off || !connected;
}

/** A tick in a circle that pops in and draws itself: the message went. Still with reduced motion. */
function SentTick() {
  return (
    <span
      aria-hidden
      className="mx-auto mb-1 grid size-12 animate-pop place-items-center rounded-full bg-success/15 text-success motion-reduce:animate-none"
    >
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor">
        <path
          d="M5 12.5l4.5 4.5L19 7.5"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={24}
          className="animate-draw motion-reduce:animate-none"
        />
      </svg>
    </span>
  );
}

function Choice({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3 rounded-lg border border-separator p-3">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-mist text-muted-foreground [&_svg]:size-3.5">
        {icon}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{title}</p>
        {children}
      </div>
    </div>
  );
}

export function SentPopup({
  open,
  onOpenChange,
  userId,
  projectName,
  app,
  working = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  projectName: string;
  /** The app the owner last used here; null with several. */
  app: string | null;
  /** The app is at work on the project now: it reads the message in its next step. */
  working?: boolean;
}) {
  const off = useSentPopupOff(userId);
  const instruction = instructionText(projectName);
  const name = app ?? 'your AI';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        // With the app at work, nothing to do: Done. Otherwise Copy, the quickest way on.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)
            ?.querySelector<HTMLButtonElement>(
              working ? '[data-done]' : '[data-copy-instruction] button',
            )
            ?.focus();
        }}
      >
        <DialogHeader className="items-center text-center sm:text-center">
          <SentTick />
          <DialogTitle>Message sent</DialogTitle>
          <DialogDescription>
            {working
              ? `${capital(name)} is working on your site now.`
              : `It's waiting for ${name} in your messages.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Choice icon={<Clock />} title={working ? 'Nothing else to do' : 'Wait for it'}>
            <p className="text-muted-foreground">
              {working
                ? `${capital(name)} reads it in its next step.`
                : `${capital(name)} reads it the next time it works on your site.`}
            </p>
          </Choice>
          <Choice icon={<Zap />} title={working ? 'Or ask again now' : 'Or ask it now'}>
            <p className="text-muted-foreground">Paste this into {name}:</p>
            <div className="mt-2 flex items-center gap-2 rounded-md bg-mist/60 py-1.5 pr-1.5 pl-2.5">
              <code className="min-w-0 flex-1 text-xs break-words">{instruction}</code>
              <span data-copy-instruction className="shrink-0">
                <CopyButton
                  value={instruction}
                  label="Copy"
                  size="xs"
                  // One width for "Copy" and "Copied": the line never reflows.
                  className="w-20 justify-center whitespace-nowrap"
                />
              </span>
            </div>
          </Choice>
        </div>
        <DialogFooter className="sm:items-center sm:justify-between">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={off}
              onChange={(event) => setSentPopupOff(userId, event.target.checked)}
            />
            Don&apos;t show this again
          </label>
          <Button type="button" data-done onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
