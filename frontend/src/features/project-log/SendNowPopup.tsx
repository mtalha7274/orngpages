import { PRODUCT_NAME } from '@repo/shared';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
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

/** The line the owner pastes into their AI: what to read, and for which project. */
export function instructionText(projectName: string): string {
  return `Check my ${PRODUCT_NAME} messages for "${projectName}" and do what I asked.`;
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="grid size-6 shrink-0 place-items-center rounded-full bg-mist text-xs font-medium text-muted-foreground"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5 text-sm">{children}</div>
    </li>
  );
}

/**
 * YOUR-AI-PLAN YA4 (you, 2026-12-17): a sent message is queued for the owner's AI, which reads it the next time it
 * works on the site. No AI app lets us start it, so "Send now" on the message opens this: the line to copy and paste
 * into the AI to have it read the message at once. With the AI at work it says so: it reads it in its next step.
 */
export function SendNowPopup({
  open,
  onOpenChange,
  projectName,
  app,
  working = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectName: string;
  /** The app at work, or the one the owner last used here; null with several. */
  app: string | null;
  /** The app is at work on the project now. */
  working?: boolean;
}) {
  const instruction = instructionText(projectName);
  const name = app ?? 'your AI';
  const Name = capital(name);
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
          <DialogTitle>Send it to {name} now</DialogTitle>
          <DialogDescription>
            {working
              ? `${Name} is working on your site and reads your message in its next step. To be sure, send it now:`
              : `Your message is queued: ${name} reads it the next time it works on your site. To start now:`}
          </DialogDescription>
        </DialogHeader>
        <ol className="flex flex-col gap-3">
          <Step n={1}>
            <p>Copy this line</p>
            <div className="mt-2 flex items-start gap-2 rounded-md border border-separator bg-mist/60 py-1.5 pr-1 pl-2.5">
              <code className="min-w-0 flex-1 py-1.5 text-xs break-words">{instruction}</code>
              <span data-copy-instruction className="shrink-0">
                {/* Just the icon (you, 2026-12-17): it turns into a tick when copied, the line never moves. */}
                <CopyButton value={instruction} label="Copy the line" iconOnly size="icon-sm" />
              </span>
            </div>
          </Step>
          <Step n={2}>
            <p>Paste it into {name} and send it.</p>
            <p className="mt-0.5 text-muted-foreground">
              {Name} reads your message here and gets to work.
            </p>
          </Step>
        </ol>
        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            <Check aria-hidden className="size-4" />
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
