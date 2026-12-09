import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A list row that unfolds and fades in when it mounts and folds away when `leaving` (see `usePresenceList`), so the
 * rows around it slide instead of jumping. Padding goes in `className`, which sits inside the part that folds.
 */
export function AnimatedRow({
  leaving = false,
  className,
  children,
}: {
  leaving?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li
      aria-hidden={leaving || undefined}
      inert={leaving || undefined}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
        'starting:grid-rows-[0fr] starting:opacity-0',
        leaving ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className={className}>{children}</div>
      </div>
    </li>
  );
}
