import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SetupStepId } from './setup-paths';
import type { Setup } from './use-setup';

const LABELS: Record<SetupStepId, string> = {
  ai: 'Your AI',
  supabase: 'Supabase',
  start: 'Start building',
};

/** The steps along the top: ticked as soon as something connects, the current one filled. */
export function SetupRail({ setup, step }: { setup: Setup; step: SetupStepId }) {
  const steps: SetupStepId[] = setup.hasSupabase ? ['ai', 'supabase', 'start'] : ['ai', 'start'];
  const at = steps.indexOf(step);
  const done: Record<SetupStepId, boolean> = {
    ai: setup.apps.length > 0,
    supabase: setup.organization !== null,
    start: false,
  };
  return (
    <nav aria-label="Setup progress">
      <ol className="flex items-center gap-2">
        {steps.map((id, index) => {
          const current = id === step;
          return (
            <li key={id} className="flex items-center gap-2">
              {index > 0 && (
                <span aria-hidden className="h-px w-5 overflow-hidden bg-foreground/12 sm:w-10">
                  <span
                    className={cn(
                      'block h-full origin-left bg-foreground/50 transition-transform duration-500 ease-out motion-reduce:transition-none',
                      index <= at ? 'scale-x-100' : 'scale-x-0',
                    )}
                  />
                </span>
              )}
              <span
                aria-current={current ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-2 text-sm transition-colors duration-300',
                  current ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-300',
                    done[id]
                      ? 'bg-success text-white'
                      : current
                        ? 'bg-ink text-paper'
                        : 'ring-1 ring-foreground/15',
                  )}
                >
                  {done[id] ? (
                    <Check className="size-3.5 motion-safe:animate-pop" strokeWidth={3} />
                  ) : (
                    index + 1
                  )}
                </span>
                <span className={cn(!current && 'max-sm:sr-only')}>{LABELS[id]}</span>
                {done[id] && <span className="sr-only">done</span>}
                {!done[id] && index < at && <span className="sr-only">skipped</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
