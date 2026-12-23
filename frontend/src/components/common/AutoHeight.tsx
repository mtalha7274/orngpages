import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Eases its height to whatever its content measures, so swapping or growing the content (a list giving way to steps,
 * a fold opening) animates instead of jumping (CLAUDE.md: every new UI piece animates). The first height applies at
 * once; reduced motion skips the easing.
 */
export function AutoHeight({ children, className }: { children: ReactNode; className?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number; eased: boolean } | null>(null);
  useLayoutEffect(() => {
    const element = inner.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = element;
      // The same content in another width (the window, a panel sliding open) is that tall at once.
      setSize((last) =>
        last?.width === width && last.height === height
          ? last
          : { width, height, eased: last?.width === width },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className={cn(
        'overflow-hidden',
        size?.eased &&
          'motion-safe:transition-[height] motion-safe:duration-300 motion-safe:ease-out',
        className,
      )}
      style={size === null ? undefined : { height: size.height }}
    >
      {/* flow-root: the content's own margins count in the height, so nothing is cut off at the end. */}
      <div ref={inner} className="flow-root">
        {children}
      </div>
    </div>
  );
}
