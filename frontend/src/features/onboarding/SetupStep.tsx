import { ArrowRight, Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

/** One step's left side: a big title, one line on why, then the one thing to do. */
export function SetupStep({
  before,
  icon,
  title,
  line,
  children,
}: {
  before?: ReactNode;
  icon?: ReactNode;
  title: string;
  line?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[31rem] flex-col gap-7 py-9 motion-safe:animate-page sm:py-12 lg:py-16">
      <div className="flex flex-col items-start gap-3">
        {before}
        {icon}
        <h1 className="text-[2rem] leading-[1.1] outline-none sm:text-[2.625rem]">{title}</h1>
        {line && <p className="text-[1.0625rem] text-pretty text-muted-foreground">{line}</p>}
      </div>
      {children}
    </div>
  );
}

/** The mark above "… is connected". */
export function SetupTick() {
  return (
    <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-success text-white shadow-[0_12px_30px_-12px_var(--color-success)] motion-safe:animate-pop">
      <Check aria-hidden className="size-6" strokeWidth={3} />
    </span>
  );
}

export function SetupContinue({ to }: { to: string }) {
  return (
    <Button asChild size="lg" className="w-full">
      <Link to={to}>
        Continue <ArrowRight aria-hidden />
      </Link>
    </Button>
  );
}

/** The quiet way past a step. */
export function SetupSkip({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Button asChild variant="ghost" className="-mt-3 self-center text-muted-foreground">
      <Link to={to}>{children}</Link>
    </Button>
  );
}

/** The white card a step's action sits in. */
export function SetupCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
      {children}
    </div>
  );
}
