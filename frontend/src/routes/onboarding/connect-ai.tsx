import {
  hostForClient,
  type McpHost,
  MCP_HOSTS,
  type McpHostId,
  mcpHost,
  mcpHostSteps,
} from '@repo/shared/mcp';
import { ArrowUpRight, Check, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/features/auth/hooks';
import { saveOwnerRequest } from '@/features/mcp/api';
import { AppLogo } from '@/features/mcp/AppLogo';
import { mcpUrl } from '@/features/mcp/HostSteps';
import { markMcpSetupSeen } from '@/features/mcp/setup-seen';
import { SetupLink, SetupStep } from '@/features/onboarding/SetupStep';
import { useSetupContext } from '@/features/onboarding/use-setup';
import { TerminalStart } from '@/features/terminal/TerminalStart';
import { env } from '@/lib/env';
import { cn } from '@/lib/utils';

/**
 * Right after sign-up (you, 2026-12-07; in steps since 2026-12-23): connect the AI you already use, or skip. A
 * description typed on the landing page before signing up waits here for the AI (saved to the account; it reads it with
 * `read_messages`).
 */
export function Component() {
  const userId = useCurrentUser()?.id;
  const { setup, host, pickHost } = useSetupContext();
  const { request } = setup;
  useEffect(() => {
    if (userId) markMcpSetupSeen(userId);
  }, [userId]);
  useEffect(() => {
    if (request) void saveOwnerRequest(request).catch(() => undefined);
  }, [request]);

  const { apps } = setup;
  if (apps.length > 0) {
    return (
      <SetupStep
        key="done"
        link={
          <SetupLink
            done
            logo={
              <AppLogo
                host={hostForClient(apps[0]!) ?? { id: 'generic', name: apps[0]! }}
                className="size-8"
              />
            }
          />
        }
        title={`${apps.join(' and ')} ${apps.length > 1 ? 'are' : 'is'} connected`}
        line="It’s ready to build with you."
        next={setup.afterAi}
      />
    );
  }
  const skip = { label: 'Skip for now', to: setup.afterAi };
  if (host) {
    return <Guide key={host} host={mcpHost(host)} skip={skip} onPick={pickHost} />;
  }
  return (
    <SetupStep
      key="pick"
      title="Connect your AI"
      line="It builds your site. You just ask."
      skip={skip}
    >
      <Apps onPick={pickHost} />
      {/* OS5: on an install with the Terminal, Claude Code or Codex in the terminal here builds it instead. */}
      <div className="empty:hidden">
        <TerminalStart />
      </div>
    </SetupStep>
  );
}

const TILE =
  'flex w-full border border-border bg-card font-medium outline-none transition-[translate,border-color,box-shadow] duration-300 ease-smooth hover:-translate-y-0.5 hover:border-foreground/30 hover:shadow-(--elevation-low) focus-visible:ring-4 focus-visible:ring-ring/15 motion-reduce:transition-none motion-reduce:hover:translate-y-0';

/** Every app we know, as tiles: the three most people have, then the ones for people who code. */
function Apps({ onPick }: { onPick: (id: McpHostId) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <ul className="grid grid-cols-3 gap-3">
        {MCP_HOSTS.filter((host) => host.group === 'card').map((host) => (
          <li key={host.id}>
            <button
              type="button"
              onClick={() => onPick(host.id)}
              className={cn(
                TILE,
                'flex-col items-center gap-4 rounded-3xl px-2 pt-8 pb-6 text-base sm:pt-10 sm:pb-7',
              )}
            >
              <AppLogo host={host} className="size-11 sm:size-12" />
              {host.name}
            </button>
          </li>
        ))}
      </ul>
      {/* One even row; on phones a list of rows, where five names don't fit side by side. */}
      <ul aria-label="Other apps" className="grid gap-2 sm:grid-cols-5 sm:gap-3">
        {MCP_HOSTS.filter((host) => host.group === 'other').map((host) => (
          <li key={host.id}>
            <button
              type="button"
              onClick={() => onPick(host.id)}
              className={cn(
                TILE,
                'items-center gap-3 rounded-2xl px-4 py-3 text-[0.9375rem] whitespace-nowrap sm:flex-col sm:gap-2.5 sm:px-1 sm:py-4 sm:text-[0.8125rem]',
              )}
            >
              <AppLogo host={host} className="size-6" />
              {host.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One app's steps, the current one lifted: opening the page or copying the address moves on to the next. The page turns
 * by itself once the app connects.
 */
function Guide({
  host,
  skip,
  onPick,
}: {
  host: McpHost;
  skip: { label: string; to: string };
  onPick: (id: McpHostId | null) => void;
}) {
  const [at, setAt] = useState(0);
  const steps = mcpHostSteps(host, mcpUrl(), env.VITE_APP_ENV === 'production');
  const after = (index: number) =>
    setAt((now) => Math.max(now, Math.min(index + 1, steps.length - 1)));
  return (
    <SetupStep
      link={<SetupLink logo={<AppLogo host={host} className="size-8" />} />}
      title={`Connect ${host.name}`}
      line={
        host.limits && (
          <>
            {host.limits}{' '}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-4"
              onClick={() => onPick('claude')}
            >
              Use Claude
            </button>
          </>
        )
      }
      back={{ label: 'All apps', onClick: () => onPick(null) }}
      skip={skip}
    >
      <div className="flex flex-col gap-4">
        <ol className="flex flex-col gap-1.5">
          {steps.map((step, index) => {
            const now = index === at;
            const passed = index < at;
            return (
              <li
                key={step.text}
                aria-current={now ? 'step' : undefined}
                className={cn(
                  'flex gap-4 rounded-2xl border p-4 transition-[background-color,border-color,box-shadow] duration-300 ease-smooth motion-reduce:transition-none',
                  now ? 'border-border bg-card shadow-(--elevation-low)' : 'border-transparent',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold transition-colors duration-300 motion-reduce:transition-none',
                    passed
                      ? 'bg-success-soft text-success'
                      : now
                        ? 'bg-ink text-paper'
                        : 'bg-card ring-1 ring-foreground/15',
                  )}
                >
                  {passed ? (
                    <Check className="size-4 motion-safe:animate-pop" strokeWidth={3} />
                  ) : (
                    index + 1
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="flex min-h-8 items-center gap-3">
                    <p
                      className={cn(
                        'min-w-0 flex-1 text-base leading-snug transition-colors duration-300',
                        now ? 'font-medium' : 'text-muted-foreground',
                      )}
                    >
                      {/* There's no project to pick yet. */}
                      {step.text.replace('this project', 'all projects')}
                    </p>
                    {step.href && (
                      <Button asChild variant={now ? 'default' : 'outline'} className="shrink-0">
                        <a
                          href={step.href}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => after(index)}
                        >
                          Open <ArrowUpRight aria-hidden />
                        </a>
                      </Button>
                    )}
                  </div>
                  {step.copy && (
                    <div className="flex items-center gap-2 rounded-xl bg-mist py-2 pr-2 pl-4">
                      <code className="min-w-0 flex-1 font-mono text-[0.8125rem] break-all">
                        {step.copy}
                      </code>
                      <CopyButton
                        value={step.copy}
                        variant={now ? 'default' : 'outline'}
                        className="shrink-0"
                        onCopied={() => after(index)}
                      />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        <div className="flex items-center justify-between gap-3 px-4 text-[0.9375rem] text-muted-foreground">
          <output className="flex items-center gap-2.5">
            <Loader2 aria-hidden className="size-4.5 motion-safe:animate-spin" />
            Waiting for {host.name}…
          </output>
          <Link
            to="/help/connect-ai-tools"
            className="underline-offset-4 hover:text-foreground hover:underline"
          >
            Help
          </Link>
        </div>
      </div>
    </SetupStep>
  );
}
