import { CircleHelp } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * A small question mark beside a label that explains it: opens on hover, on keyboard focus, and on tap (a plain tooltip
 * never opens on a phone). Tapping anywhere else closes it. It brings its own provider, so it works on any page.
 */
export function HelpTip({
  label,
  children,
  className,
}: {
  /** What it explains, for screen readers ("About Project name"). */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`About ${label}`}
            onClick={() => setOpen(true)}
            className={cn(
              'inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground/70 transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40',
              className,
            )}
          >
            <CircleHelp aria-hidden className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-64 text-pretty">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
