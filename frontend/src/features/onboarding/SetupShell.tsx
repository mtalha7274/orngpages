import { PRODUCT_NAME } from '@repo/shared';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { StartShell } from '@/routes/projects/start';
import type { SetupStep } from './setup-paths';
import type { Setup } from './use-setup';

const LABELS: Record<SetupStep, string> = {
  ai: 'Your AI',
  supabase: 'Supabase',
  start: 'Start building',
};

/** One step after sign-up: how far along the owner is, what to do and why, then the step itself. */
export function SetupShell({
  setup,
  step,
  title,
  description,
  why,
  children,
}: {
  setup: Setup;
  step: SetupStep;
  title: string;
  description: ReactNode;
  /** Why the step is there; the last one needs no reason. */
  why?: ReactNode;
  children: ReactNode;
}) {
  return (
    <StartShell>
      <div className="flex flex-1 flex-col items-center overflow-y-auto px-4 py-12">
        <div className="my-auto w-full max-w-md">
          <SetupProgress setup={setup} step={step} />
          {/* Each step eases in as the one before it is done. */}
          <div key={step} className="mt-8 animate-rise motion-reduce:animate-none">
            <p className="text-xs text-muted-foreground">Set up {PRODUCT_NAME}</p>
            <h2 className="mt-1 font-heading text-2xl font-semibold tracking-tight">{title}</h2>
            <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{description}</p>
            {why && (
              <p className="mt-4 rounded-xl bg-muted/50 px-4 py-3 text-[13px] text-pretty text-muted-foreground">
                <span className="font-medium text-foreground">Why it matters.</span> {why}
              </p>
            )}
            {children}
          </div>
        </div>
      </div>
    </StartShell>
  );
}

/** The bar on top: a piece per step, half full while it's being done and full once it is. */
function SetupProgress({ setup, step }: { setup: Setup; step: SetupStep }) {
  const steps: SetupStep[] = setup.hasSupabase ? ['ai', 'supabase', 'start'] : ['ai', 'start'];
  const now = steps.indexOf(step);
  const done: Record<SetupStep, boolean> = {
    ai: setup.apps.length > 0,
    supabase: setup.organization !== null,
    start: false,
  };
  return (
    <nav aria-label="Setup progress">
      <p className="sr-only">
        Step {now + 1} of {steps.length}
      </p>
      <ol className="flex gap-2">
        {steps.map((id, index) => {
          const later = !done[id] && index < now;
          return (
            <li
              key={id}
              aria-current={id === step ? 'step' : undefined}
              className="flex min-w-0 flex-1 flex-col gap-2"
            >
              <span aria-hidden className="h-1 overflow-hidden rounded-full bg-foreground/[0.08]">
                <span
                  className={cn(
                    'block h-full origin-left rounded-full transition-transform duration-500 ease-out motion-reduce:transition-none',
                    done[id] ? 'bg-success' : 'bg-foreground',
                    done[id] ? 'scale-x-100' : id === step ? 'scale-x-50' : 'scale-x-0',
                  )}
                />
              </span>
              <span
                className={cn(
                  'flex items-center gap-1 text-xs',
                  id === step ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                {done[id] && (
                  <Check aria-hidden className="size-3.5 shrink-0 animate-pop text-success" />
                )}
                <span className="truncate">{LABELS[id]}</span>
                {done[id] && <span className="sr-only">done</span>}
                {later && <span className="shrink-0 font-normal">· later</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** What's connected, in place of the way to connect it. */
export function SetupDone({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <output className="mt-5 flex animate-rise items-center gap-3 rounded-xl border border-separator px-4 py-3 text-sm motion-reduce:animate-none">
      {icon}
      <span className="min-w-0 flex-1 font-medium">{children}</span>
      <Check aria-hidden className="size-4 shrink-0 animate-pop text-success" />
    </output>
  );
}

export function SetupContinue({ to }: { to: string }) {
  return (
    <Button asChild className="mt-5 w-full animate-rise motion-reduce:animate-none">
      <Link to={to}>Continue</Link>
    </Button>
  );
}

/** The quiet way past a step, with what it means. */
export function SetupSkip({
  to,
  label,
  children,
}: {
  to: string;
  label: string;
  children?: ReactNode;
}) {
  return (
    <div className="mt-4 flex flex-col items-center gap-1 text-center">
      <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
        <Link to={to}>{label}</Link>
      </Button>
      {children && <p className="text-xs text-pretty text-muted-foreground">{children}</p>}
    </div>
  );
}
