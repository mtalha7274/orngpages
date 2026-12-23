import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Eases its height to whatever its content measures, so swapping or growing the content (a list giving way to steps,
 * a fold opening) animates instead of jumping (CLAUDE.md: every new UI piece animates). The first height applies at
 * once; reduced motion skips the easing.
 */
export function AutoHeight({ children, className }: { children: ReactNode; className?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = inner.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    setHeight(element.offsetHeight);
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className={cn(
        'overflow-hidden motion-safe:transition-[height] motion-safe:duration-300 motion-safe:ease-out',
        className,
      )}
      style={height === null ? undefined : { height }}
    >
      {/* flow-root: the content's own margins count in the height, so nothing is cut off at the end. */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  );
}
