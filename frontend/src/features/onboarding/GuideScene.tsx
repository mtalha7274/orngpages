import type { McpHost, McpHostStep } from '@repo/shared/mcp';
import { PRODUCT_NAME } from '@repo/shared';
import { Check, MousePointer2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { MarketingMark } from '@/components/marketing/MarketingBrand';
import { AppLogo } from '@/features/mcp/AppLogo';
import { cn } from '@/lib/utils';

/** What the owner is looking for in the app at this step, drawn plainly: the labels are real, the rest is a sketch. */
export function GuideScene({ host, step }: { host: McpHost; step: McpHostStep }) {
  const { view } = step;
  return (
    <div key={`${host.id}-${step.title}`} className="w-full motion-safe:animate-page">
      <div
        className={cn(
          'overflow-hidden rounded-2xl shadow-(--elevation-high) ring-1',
          view.kind === 'terminal' ? 'bg-ink text-paper ring-ink' : 'bg-card ring-border',
        )}
      >
        <div
          className={cn(
            'flex h-11 items-center gap-2.5 border-b px-4 text-[0.8125rem] font-medium',
            view.kind === 'terminal' ? 'border-white/10' : 'border-border',
          )}
        >
          {view.kind === 'approve' ? (
            <>
              <MarketingMark className="size-5 gap-0.5" /> {PRODUCT_NAME}
            </>
          ) : (
            <>
              <AppLogo host={host} className="size-4.5" /> {host.name}
            </>
          )}
        </div>
        {view.kind === 'page' && (
          <div className="flex h-72">
            <div className="flex w-28 shrink-0 flex-col gap-3.5 border-r border-border bg-mist/50 p-4">
              {['w-14', 'w-16', 'w-10', 'w-12', 'w-15'].map((width) => (
                <Bar key={width} className={width} />
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-4 p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-lg font-semibold tracking-tight">{view.title}</span>
                <Press>{view.button}</Press>
              </div>
              {[0, 1, 2].map((row) => (
                <span
                  key={row}
                  className="flex items-center gap-3 rounded-xl p-3 ring-1 ring-border"
                >
                  <span className="size-7 rounded-lg bg-mist" />
                  <Bar className="w-24" />
                </span>
              ))}
            </div>
          </div>
        )}
        {view.kind === 'form' && (
          <div className="flex min-h-72 items-center justify-center bg-mist/60 p-6">
            <div className="flex w-full flex-col gap-4 rounded-2xl bg-card p-5 shadow-(--elevation-low) ring-1 ring-border">
              <span className="text-lg font-semibold tracking-tight">{view.title}</span>
              {step.name && <Filled>{step.name}</Filled>}
              {step.copy && <Filled>{step.copy}</Filled>}
              {view.choices?.map((choice) => (
                <span
                  key={choice}
                  className="flex items-center gap-2.5 text-[0.9375rem] font-medium"
                >
                  <Ticked /> {choice}
                </span>
              ))}
              {view.button && (
                <span className="self-end">
                  <Press>{view.button}</Press>
                </span>
              )}
            </div>
          </div>
        )}
        {view.kind === 'terminal' && (
          <div className="min-h-56 p-5 font-mono text-[0.8125rem] leading-relaxed break-all">
            <span className="text-paper/50">{step.copy?.startsWith('{') ? '' : '$ '}</span>
            {step.copy}
            <span className="ml-1 inline-block h-[1.1em] w-2 translate-y-[0.2em] bg-paper motion-safe:animate-[blink_1.1s_steps(1)_infinite]" />
          </div>
        )}
        {view.kind === 'approve' && (
          <div className="flex min-h-72 flex-col justify-center gap-5 p-7">
            <span className="flex items-center gap-3 text-lg font-semibold tracking-tight">
              <AppLogo host={host} className="size-7" /> {host.name} wants to connect
            </span>
            <span className="flex items-center gap-2.5 text-[0.9375rem] font-medium">
              <Ticked /> All my projects
            </span>
            <span className="flex">
              <Press>Allow</Press>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function Bar({ className }: { className?: string }) {
  return <span className={cn('h-2 rounded-full bg-pebble/70', className)} />;
}

function Filled({ children }: { children: ReactNode }) {
  return (
    <span className="truncate rounded-xl px-3.5 py-2.5 font-mono text-[0.8125rem] ring-1 ring-border">
      {children}
    </span>
  );
}

function Ticked() {
  return (
    <span className="grid size-5 shrink-0 place-items-center rounded-md bg-ink text-paper">
      <Check className="size-3.5" strokeWidth={3} />
    </span>
  );
}

/** The button to press, with the pointer on it. */
function Press({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-flex shrink-0 rounded-full bg-ink px-4 py-2 text-[0.8125rem] font-medium whitespace-nowrap text-paper ring-4 ring-(--sun-orange)/35">
      {children}
      <MousePointer2 className="absolute -right-1.5 -bottom-3 size-5 fill-paper text-ink motion-safe:animate-float" />
    </span>
  );
}
