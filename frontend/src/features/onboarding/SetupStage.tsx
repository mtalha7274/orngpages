import { type McpHostId, hostForClient, mcpHost } from '@repo/shared/mcp';
import { Check, Loader2, ShoppingBag } from 'lucide-react';
import type { ReactNode } from 'react';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import { AppLogo } from '@/features/mcp/AppLogo';
import { guideSteps } from '@/features/mcp/HostGuide';
import { cn } from '@/lib/utils';
import { GuideScene } from './GuideScene';
import type { SetupStepId } from './setup-paths';
import type { Setup } from './use-setup';

/** `now`: being connected on this step. `off`: not yet, or skipped. */
type State = 'off' | 'now' | 'done';

const EXAMPLE = 'Make a site for my flower shop';
const PRODUCTS = [
  { name: 'Spring bouquet', photo: '/marketing/florist-peonies.webp' },
  { name: 'Coral peonies', photo: '/marketing/florist-coral.webp' },
];

/**
 * The setup, drawn: the owner's AI, the site it builds, the Supabase that keeps the site's data. Each part wakes up as
 * it connects. While the owner follows an app's guide, it shows what to look for in that app instead. Decorative (the steps say the same in words), and only beside them: phones go without.
 */
export function SetupStage({
  setup,
  step,
  host,
  guideAt,
}: {
  setup: Setup;
  step: SetupStepId;
  host: McpHostId | null;
  /** The open step of the picked app's guide. */
  guideAt: number;
}) {
  const connected = setup.apps[0];
  const ai: State = connected ? 'done' : step === 'ai' ? 'now' : 'off';
  const supabase: State = setup.organization ? 'done' : step === 'supabase' ? 'now' : 'off';
  const app = connected
    ? (hostForClient(connected) ?? { id: 'generic', name: connected })
    : host
      ? mcpHost(host)
      : null;
  const guided = step === 'ai' && !connected && host ? mcpHost(host) : null;
  return (
    <StageFrame>
      {guided ? (
        <div key="guide" className="w-full max-w-[29rem] motion-safe:animate-page">
          <GuideScene host={guided} step={guideSteps(guided, true)[guideAt]!} />
        </div>
      ) : (
        <div
          key="site"
          className="flex w-full max-w-[27rem] flex-col items-center motion-safe:animate-page"
        >
          <Part state={ai} waiting={ai === 'now' && app !== null}>
            {app ? (
              <span key={app.id} className="flex motion-safe:animate-pop">
                <AppLogo host={app} className="size-7" />
              </span>
            ) : (
              <span className="flex -space-x-2">
                {(['claude', 'chatgpt', 'gemini'] as const).map((id) => (
                  <span
                    key={id}
                    className="grid size-8 place-items-center rounded-full bg-card ring-1 ring-border"
                  >
                    <AppLogo host={mcpHost(id)} className="size-4.5" />
                  </span>
                ))}
              </span>
            )}
            <span className="line-clamp-2 min-w-0 flex-1 text-[0.9375rem] font-medium">
              {setup.request ?? EXAMPLE}
            </span>
          </Part>
          <Line state={ai} />
          <Site awake={ai === 'done'} building={step === 'start' && ai === 'done'} />
          {setup.hasSupabase && (
            <>
              <Line state={supabase} up />
              <Part state={supabase}>
                <SupabaseMark className="size-7" />
                <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">
                  {setup.organization ?? 'Supabase'}
                </span>
              </Part>
            </>
          )}
        </div>
      )}
    </StageFrame>
  );
}

/** The right side's panel; empty while what's connected loads. */
export function StageFrame({ children }: { children?: ReactNode }) {
  return (
    <aside
      aria-hidden
      className="setup-stage relative isolate m-3 hidden min-h-0 overflow-hidden rounded-2xl ring-1 ring-border select-none lg:block"
    >
      <div className="flex h-full flex-col items-center justify-center px-8 py-6">{children}</div>
    </aside>
  );
}

function Part({
  state,
  waiting = state === 'now',
  children,
}: {
  state: State;
  waiting?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex w-full max-w-[22rem] items-center gap-3 rounded-2xl bg-card px-4 py-3.5 ring-1 ring-border transition-[opacity,scale,box-shadow] duration-500 ease-smooth motion-reduce:transition-none',
        state === 'off' ? 'scale-[0.97] opacity-50' : 'shadow-(--elevation-low)',
      )}
    >
      {children}
      {state === 'done' ? (
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-success text-white motion-safe:animate-pop">
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      ) : (
        waiting && (
          <Loader2 className="size-5 shrink-0 text-muted-foreground motion-safe:animate-spin" />
        )
      )}
    </div>
  );
}

/** The line between two parts: dashed, with a dot running along it while connecting, solid once connected. */
function Line({ state, up = false }: { state: State; up?: boolean }) {
  return (
    <span className={cn('relative h-9 w-0.5 shrink-0', up && 'rotate-180')}>
      <span className="absolute inset-0 bg-[repeating-linear-gradient(to_bottom,var(--pebble)_0_4px,transparent_4px_8px)]" />
      <span
        className={cn(
          'absolute inset-0 origin-top bg-success transition-transform duration-700 ease-smooth motion-reduce:transition-none',
          state === 'done' ? 'scale-y-100' : 'scale-y-0',
        )}
      />
      {state === 'now' && (
        <span className="absolute left-1/2 size-2 -translate-1/2 rounded-full bg-ink motion-safe:animate-travel motion-reduce:top-1/2" />
      )}
    </span>
  );
}

/** A small shop's site in a browser window: pale until there's an AI to build it. */
function Site({ awake, building }: { awake: boolean; building: boolean }) {
  return (
    <div className="relative w-full overflow-hidden rounded-2xl bg-card shadow-(--elevation-high) ring-1 ring-border">
      <div className="flex h-9 items-center gap-1.5 border-b border-border px-3.5">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-2.5 rounded-full bg-pebble" />
        ))}
      </div>
      <div
        className={cn(
          'transition-[filter,opacity] duration-1000 ease-smooth motion-reduce:transition-none',
          !awake && 'opacity-45 grayscale',
        )}
      >
        <div className="relative isolate flex h-36 flex-col items-start justify-end gap-2.5 p-4 text-white">
          <img
            src="/marketing/florist-shop.webp"
            alt=""
            className="absolute inset-0 -z-20 size-full object-cover object-[50%_66%]"
          />
          <span className="absolute inset-0 -z-10 bg-linear-to-t from-black/75 to-black/10" />
          <span className="text-xl font-semibold tracking-tight">Fresh flowers, today</span>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-medium text-ink">
            Order now
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3 p-3">
          {PRODUCTS.map((product) => (
            <span
              key={product.name}
              className="flex items-center gap-2.5 rounded-xl p-1.5 ring-1 ring-border"
            >
              <img src={product.photo} alt="" className="size-11 rounded-lg object-cover" />
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{product.name}</span>
              <ShoppingBag className="mr-1 size-3.5 shrink-0 text-muted-foreground" />
            </span>
          ))}
        </div>
      </div>
      {building && (
        <span className="absolute inset-0 bg-linear-to-r from-transparent via-white/50 to-transparent motion-safe:animate-sweep motion-reduce:hidden" />
      )}
    </div>
  );
}
