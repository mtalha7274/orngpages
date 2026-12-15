import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Words at work: a soft light runs through the text itself (muted to full contrast), never behind it, so the label
 * stays readable at every frame. Still with reduced motion. Used for a step under way, in our chat and in the log.
 */
export function ShimmerText({
  children,
  className,
  slow = false,
  block = false,
}: {
  children: ReactNode;
  className?: string;
  /** A calmer pass, for work that goes on for minutes (the Changes panel: you, 2026-12-07). */
  slow?: boolean;
  /**
   * For paragraphs and lists (Markdown). An inline span paints its light only on its own line boxes, not inside the
   * blocks it holds, so their text came out transparent: blank space the note's height (2026-12-15).
   */
  block?: boolean;
}) {
  const Tag = block ? 'div' : 'span';
  return (
    <Tag
      className={cn(
        'bg-[linear-gradient(100deg,var(--muted-foreground)_30%,var(--foreground)_50%,var(--muted-foreground)_70%)] bg-size-[200%_100%] bg-clip-text text-transparent',
        slow ? 'motion-safe:animate-shimmer-slow' : 'motion-safe:animate-shimmer',
        className,
      )}
    >
      {children}
    </Tag>
  );
}
