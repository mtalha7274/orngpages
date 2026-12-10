import '@fontsource-variable/geist';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import { type ReactNode, useEffect } from 'react';
import { MarketingThemeContext } from '@/components/common/marketing-theme';
import { cn } from '@/lib/utils';

const PAPER = '#fbfaf8';

/**
 * The public pages' wrapper (sign-in, help, and an edition's public pages). Their look is fixed and light whatever the
 * app's theme is (`.marketing` in globals.css), and while one is open the browser chrome (scrollbars, the address
 * bar tint) follows it too.
 */
export function MarketingShell({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const root = document.documentElement;
    const meta = document.querySelector('meta[name="theme-color"]');
    const previousTint = meta?.getAttribute('content') ?? null;
    root.style.colorScheme = 'light';
    meta?.setAttribute('content', PAPER);
    return () => {
      root.style.colorScheme = '';
      if (previousTint !== null) {
        meta?.setAttribute('content', previousTint);
      }
    };
  }, []);

  return (
    <MarketingThemeContext value>
      <div className={cn('marketing flex min-h-dvh flex-1 flex-col antialiased', className)}>
        {children}
      </div>
    </MarketingThemeContext>
  );
}

/** The width every public page lines up to. */
export function Container({
  id,
  className,
  children,
}: {
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className={cn('mx-auto w-full max-w-[76rem] px-4 sm:px-8', className)}>
      {children}
    </div>
  );
}

/** A soft sunrise of warm colour behind a hero or a call-out. Decorative; still under reduced motion. */
export function SunriseGlow({
  className,
  glowClassName,
  intensity = 1,
}: {
  className?: string;
  /** Moves or resizes the glow itself (it sits a little below the middle by default). */
  glowClassName?: string;
  intensity?: number;
}) {
  return (
    <div
      aria-hidden
      className={cn('pointer-events-none absolute inset-0 -z-10 overflow-hidden', className)}
      style={{ opacity: intensity }}
    >
      <div
        className={cn(
          'absolute top-[38%] left-1/2 aspect-[2/1] w-[min(150vw,110rem)] -translate-x-1/2',
          glowClassName,
        )}
      >
        <div className="absolute inset-0 motion-safe:animate-drift">
          <span className="absolute top-[18%] left-[12%] size-[46%] rounded-full bg-(--sun-violet) opacity-55 blur-[90px]" />
          <span className="absolute top-[8%] left-[30%] size-[52%] rounded-full bg-(--sun-pink) opacity-70 blur-[100px]" />
          <span className="absolute top-[22%] left-[46%] size-[44%] rounded-full bg-(--sun-orange) opacity-60 blur-[100px]" />
          <span className="absolute top-[30%] left-[36%] size-[34%] rounded-full bg-(--sun-coral) opacity-45 blur-[90px]" />
          <span className="absolute top-[4%] left-[58%] size-[34%] rounded-full bg-(--sun-peach) opacity-80 blur-[90px]" />
        </div>
      </div>
    </div>
  );
}

/** Small uppercase label above a section title. */
export function Eyebrow({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p
      className={cn(
        'text-[0.8125rem] font-medium tracking-[0.08em] text-muted-foreground uppercase',
        className,
      )}
    >
      {children}
    </p>
  );
}

/** One italic serif word or phrase inside a sans headline. */
export function Accent({ children }: { children: ReactNode }) {
  return <span className="font-serif font-normal tracking-[-0.01em] italic">{children}</span>;
}
