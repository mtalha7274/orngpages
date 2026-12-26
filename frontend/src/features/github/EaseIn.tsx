import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const FOLD =
  'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none';

/** Something the card starts to show: it unfolds into place. */
export function EaseIn({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn(FOLD, 'grid-rows-[1fr] starting:grid-rows-[0fr] starting:opacity-0')}>
      <div className={cn('min-h-0 overflow-hidden', className)}>{children}</div>
    </div>
  );
}

/** Opens and closes. Closed, what's inside can't be reached. */
export function Fold({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={cn(FOLD, open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0')}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
