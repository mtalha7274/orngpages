import { ArrowLeft, ArrowRight, Check, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { MarketingMark } from '@/components/marketing/MarketingBrand';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const COLUMN = 'mx-auto w-full max-w-[33rem]';

/**
 * One step's left side: what's being joined, a big title, one line on why and the one thing to do; the ways back and on
 * in a bar that stays at the foot. The marks and the title sit at the same height on every step, whatever is below
 * them, so going on (or an app connecting) changes the words and moves nothing.
 */
export function SetupStep({
  link,
  title,
  line,
  back,
  skip,
  next,
  children,
}: {
  link: ReactNode;
  title: string;
  line?: ReactNode;
  back?: { label: string } & ({ to: string } | { onClick: () => void });
  /** The quiet way past the step. */
  skip?: { label: string; to: string };
  /** Once the step is done. */
  next?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 sm:px-10">
        <div
          className={cn(COLUMN, 'flex flex-col gap-8 py-9 sm:pt-[clamp(2.5rem,9vh,6rem)] sm:pb-12')}
        >
          <div className="flex flex-col items-start gap-3.5">
            {link}
            <h1
              key={title}
              className="text-[2.125rem] leading-[1.06] outline-none motion-safe:animate-page sm:text-[3rem]"
            >
              {title}
            </h1>
            {line && (
              <div
                key={`${title} line`}
                className="text-[1.0625rem] leading-relaxed text-pretty text-muted-foreground motion-safe:animate-page sm:text-lg"
              >
                {line}
              </div>
            )}
          </div>
          {children && (
            <div className="flex flex-col gap-8 motion-safe:animate-page">{children}</div>
          )}
        </div>
      </div>
      <footer className="shrink-0 border-t border-border bg-card px-5 sm:px-10">
        <div className={cn(COLUMN, 'flex h-18 items-center justify-between gap-3')}>
          {back ? (
            'to' in back ? (
              <Button asChild variant="ghost" className="-ml-3 text-muted-foreground">
                <Link to={back.to}>
                  <ArrowLeft aria-hidden /> {back.label}
                </Link>
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="-ml-3 text-muted-foreground"
                onClick={back.onClick}
              >
                <ArrowLeft aria-hidden /> {back.label}
              </Button>
            )
          ) : (
            <span />
          )}
          {next ? (
            <Button asChild size="lg" className="min-w-40 motion-safe:animate-pop">
              <Link to={next}>
                Continue <ArrowRight aria-hidden />
              </Link>
            </Button>
          ) : (
            skip && (
              <Button asChild variant="ghost" className="-mr-3 text-muted-foreground">
                <Link to={skip.to}>{skip.label}</Link>
              </Button>
            )
          )}
        </div>
      </footer>
    </>
  );
}

/** What's being joined: the app or Supabase on one side, us on the other. The tick lands once it's done. Without a
 * logo, the app isn't picked yet. */
export function SetupLink({ logo, done = false }: { logo?: ReactNode; done?: boolean }) {
  const tile =
    'grid size-16 place-items-center rounded-[1.25rem] border border-border bg-card shadow-(--elevation-low)';
  return (
    <div aria-hidden className="mb-2.5 flex items-center">
      <span className={tile}>
        {logo ?? <Sparkles className="size-7 text-muted-foreground" strokeWidth={1.75} />}
      </span>
      <span
        className={cn(
          'relative h-0.5 w-14',
          done
            ? 'bg-success'
            : 'bg-[repeating-linear-gradient(to_right,var(--pebble)_0_4px,transparent_4px_8px)]',
        )}
      >
        {done && (
          <span className="absolute top-1/2 left-1/2 -mt-3.5 -ml-3.5 grid size-7 place-items-center rounded-full bg-success text-white ring-4 ring-background motion-safe:animate-pop">
            <Check className="size-4" strokeWidth={3} />
          </span>
        )}
      </span>
      <span className={tile}>
        <MarketingMark className="size-9 gap-1" />
      </span>
    </div>
  );
}

/** The white card a step's action sits in. */
export function SetupCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5 rounded-3xl border border-border bg-card p-5 shadow-(--elevation-low) sm:p-6">
      {children}
    </div>
  );
}
