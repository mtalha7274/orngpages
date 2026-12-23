import { type McpHost, type McpHostStep, mcpHostSteps } from '@repo/shared/mcp';
import { ArrowRight, ArrowUpRight, Check, Loader2 } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { env } from '@/lib/env';
import { cn } from '@/lib/utils';
import { mcpUrl } from './HostSteps';

/** One app's steps up to signing in, the last one: from there the page notices the connection by itself. */
export function guideSteps(host: McpHost, allProjects: boolean): McpHostStep[] {
  const steps = mcpHostSteps(host, mcpUrl(), env.VITE_APP_ENV === 'production').filter(
    (step) => !step.afterConnecting,
  );
  if (allProjects) {
    // Right after sign-up there's no project to pick: the approval page then asks for all of them.
    for (const step of steps) step.text = step.text.replace('this project', 'all projects');
  }
  return steps;
}

/** What to do in the app once it's connected (Claude: turn it on in the chat), if anything. */
export function afterConnectingText(host: McpHost | null): string | null {
  if (!host) return null;
  return (
    mcpHostSteps(host, mcpUrl(), env.VITE_APP_ENV === 'production').find(
      (step) => step.afterConnecting,
    )?.text ?? null
  );
}

/**
 * Connecting an app one step at a time (you, 2026-12-23: "just like in the Firebase"): only the current step is open,
 * Next opens the one after it, and a step that's done folds to a tick that opens it again. The button to press is the
 * dark one: Open or Copy first, then Next.
 */
export function HostGuide({
  host,
  at,
  onAt,
  allProjects = false,
  compact = false,
}: {
  host: McpHost;
  /** The open step. */
  at: number;
  onAt: (at: number) => void;
  allProjects?: boolean;
  /** In the builder's card. */
  compact?: boolean;
}) {
  const id = useId();
  const steps = guideSteps(host, allProjects);
  // Opened or copied: Next takes over as the button to press.
  const [acted, setActed] = useState<ReadonlySet<number>>(new Set());
  const act = (index: number) => setActed((current) => new Set(current).add(index));
  const headings = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (index: number) => {
    onAt(index);
    headings.current[index]?.focus({ preventScroll: true });
  };
  const size = compact ? 'sm' : 'default';

  return (
    <ol className="flex flex-col">
      {steps.map((step, index) => {
        const open = index === at;
        const done = index < at;
        const last = index === steps.length - 1;
        const ready = acted.has(index) || (!step.href && !step.copy);
        return (
          <li key={step.title} className={cn('relative flex', compact ? 'gap-3' : 'gap-4')}>
            {!last && (
              <span
                aria-hidden
                className={cn(
                  'absolute w-px overflow-hidden bg-foreground/12',
                  compact ? 'top-7 -bottom-0.5 left-3' : 'top-10 -bottom-1 left-4',
                )}
              >
                <span
                  className={cn(
                    'block size-full origin-top bg-success transition-transform duration-500 ease-out motion-reduce:transition-none',
                    done ? 'scale-y-100' : 'scale-y-0',
                  )}
                />
              </span>
            )}
            <span
              aria-hidden
              className={cn(
                'relative grid shrink-0 place-items-center rounded-full font-semibold transition-colors duration-300 motion-reduce:transition-none',
                compact ? 'mt-0.5 size-6 text-xs' : 'mt-1 size-8 text-sm',
                done
                  ? 'bg-success text-white'
                  : open
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground ring-1 ring-foreground/15',
              )}
            >
              {done ? (
                <Check
                  className={cn('motion-safe:animate-pop', compact ? 'size-3.5' : 'size-4')}
                  strokeWidth={3}
                />
              ) : (
                index + 1
              )}
            </span>
            <div className={cn('min-w-0 flex-1', !last && (compact ? 'pb-2' : 'pb-4'))}>
              <button
                type="button"
                ref={(element) => {
                  headings.current[index] = element;
                }}
                aria-expanded={open}
                aria-controls={`${id}-${index}`}
                onClick={() => onAt(index)}
                className={cn(
                  'flex w-full items-center rounded-lg text-left font-medium transition-colors duration-300 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40',
                  compact ? 'min-h-7 text-sm' : 'min-h-10 text-lg tracking-[-0.01em]',
                  open ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {step.title}
                {done && <span className="sr-only">, done</span>}
              </button>
              <div
                id={`${id}-${index}`}
                inert={!open || undefined}
                className={cn(
                  'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
                  open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                )}
              >
                <div className="min-h-0 overflow-hidden">
                  <div
                    className={cn(
                      'flex flex-col',
                      compact ? 'gap-3 pt-0.5 pb-3 text-sm' : 'gap-5 pt-1 pb-4 text-base',
                    )}
                  >
                    <p className="leading-relaxed text-pretty text-muted-foreground">{step.text}</p>
                    {step.name && (
                      <Field label="Name" value={step.name} compact={compact}>
                        <CopyButton value={step.name} aria-label="Copy the name" size={size} />
                      </Field>
                    )}
                    {step.copy && (
                      <Field
                        label={step.name ? 'Address' : undefined}
                        value={step.copy}
                        compact={compact}
                      >
                        <CopyButton
                          value={step.copy}
                          size={size}
                          variant={ready ? 'outline' : 'default'}
                          onCopied={() => act(index)}
                        />
                      </Field>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {step.href && (
                        <Button asChild size={size} variant={ready ? 'outline' : 'default'}>
                          <a
                            href={step.href}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => act(index)}
                          >
                            Open {host.name} <ArrowUpRight aria-hidden />
                          </a>
                        </Button>
                      )}
                      {last ? (
                        <output className="flex items-center gap-2.5 py-1.5 font-medium">
                          <Loader2
                            aria-hidden
                            className={cn(
                              'text-muted-foreground motion-safe:animate-spin',
                              compact ? 'size-4' : 'size-5',
                            )}
                          />
                          Waiting for {host.name} to connect…
                        </output>
                      ) : (
                        <Button
                          type="button"
                          size={size}
                          variant={ready ? 'default' : 'outline'}
                          onClick={() => go(index + 1)}
                        >
                          Next <ArrowRight aria-hidden />
                        </Button>
                      )}
                      {index > 0 && (
                        <Button
                          type="button"
                          size={size}
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => go(index - 1)}
                        >
                          Previous
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Field({
  label,
  value,
  compact,
  children,
}: {
  label?: string;
  value: string;
  compact: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', label === 'Address' && !compact && '-mt-2')}>
      {label && <span className="text-[0.8125rem] font-medium">{label}</span>}
      <div
        className={cn(
          'flex items-center gap-2 rounded-xl border border-border bg-card',
          compact ? 'py-1 pr-1 pl-3' : 'py-1.5 pr-1.5 pl-4',
        )}
      >
        <code
          className={cn(
            'min-w-0 flex-1 font-mono break-all',
            compact ? 'text-xs' : 'text-[0.8125rem]',
          )}
        >
          {value}
        </code>
        <span className="shrink-0">{children}</span>
      </div>
    </div>
  );
}
