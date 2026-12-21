import type { BackendStep } from '@repo/shared/backend';
import { ArrowUpRight, Check, ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useBackendStep } from './api';

/** EXTERNAL-BACKEND-PLAN EB4: one thing only the owner can do, with where to click and what to copy there. */
export function OwnerStep({
  projectId,
  step,
  canDo,
}: {
  projectId: string;
  step: BackendStep;
  canDo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const change = useBackendStep(projectId);
  const done = step.doneAt !== null;
  // Saving the key ticks it off by itself.
  const byKey = step.secretName !== null;

  return (
    <div className="flex flex-col px-4 py-3">
      <div className="flex items-center gap-3">
        <button
          type="button"
          // A native checkbox can't draw the tick easing in.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="checkbox"
          aria-checked={done}
          aria-label={step.title}
          disabled={!canDo || (byKey && !done)}
          onClick={() => change.mutate({ id: step.id, done: !done })}
          className={cn(
            'grid size-[18px] shrink-0 place-items-center rounded-full border transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none',
            done
              ? 'border-transparent bg-success text-white'
              : 'border-foreground/25 enabled:hover:border-foreground/50',
          )}
        >
          <Check
            aria-hidden
            className={cn(
              'size-3 transition-[opacity,scale] duration-200 motion-reduce:transition-none',
              done ? 'opacity-100' : 'scale-50 opacity-0',
            )}
          />
        </button>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((before) => !before)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span
            className={cn(
              'min-w-0 flex-1 text-[13px] font-medium transition-colors duration-200',
              done && 'text-muted-foreground line-through',
            )}
          >
            {step.title}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              'size-4 shrink-0 text-muted-foreground/70 transition-transform duration-200 motion-reduce:transition-none',
              open && 'rotate-180',
            )}
          />
        </button>
      </div>
      <div
        id={id}
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-3 pt-3 pl-[30px]">
            {step.steps.length > 0 && (
              <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-[13px] text-pretty marker:text-muted-foreground">
                {step.steps.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ol>
            )}
            {step.values.map((row) => (
              <div key={row.label} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">{row.label}</span>
                <span className="flex items-center gap-1 rounded-lg bg-foreground/[0.04] py-1 pr-1 pl-3">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs">{row.value}</code>
                  <CopyButton iconOnly value={row.value} label={`Copy ${row.label}`} />
                </span>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              {step.secretName && !done && (
                <Button asChild size="sm">
                  <Link
                    to={`/projects/${projectId}/secrets?add=${encodeURIComponent(step.secretName)}`}
                  >
                    Add {step.secretName}
                  </Link>
                </Button>
              )}
              {step.url && (
                <Button asChild size="sm" variant="outline">
                  {/* Written by the owner's AI: say where it goes. */}
                  <a href={step.url} target="_blank" rel="noreferrer noopener">
                    Open {new URL(step.url).hostname}
                    <ArrowUpRight aria-hidden />
                  </a>
                </Button>
              )}
              {canDo && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  onClick={() => change.mutate({ id: step.id, done: 'remove' })}
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
