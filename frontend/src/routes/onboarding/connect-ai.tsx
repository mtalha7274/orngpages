import { type McpHost, MCP_HOSTS, type McpHostId, mcpHost, mcpHostSteps } from '@repo/shared/mcp';
import { ArrowLeft, ArrowUpRight, Loader2 } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/features/auth/hooks';
import { saveOwnerRequest } from '@/features/mcp/api';
import { AppLogo } from '@/features/mcp/AppLogo';
import { mcpUrl } from '@/features/mcp/HostSteps';
import { markMcpSetupSeen } from '@/features/mcp/setup-seen';
import {
  SetupCard,
  SetupContinue,
  SetupSkip,
  SetupStep,
  SetupTick,
} from '@/features/onboarding/SetupStep';
import { useSetupContext } from '@/features/onboarding/use-setup';
import { TerminalStart } from '@/features/terminal/TerminalStart';
import { env } from '@/lib/env';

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

  if (setup.apps.length > 0) {
    return (
      <SetupStep
        key="done"
        icon={<SetupTick />}
        title={`${setup.apps.join(' and ')} ${setup.apps.length > 1 ? 'are' : 'is'} connected`}
        line="It’s ready to build with you."
      >
        <SetupContinue to={setup.afterAi} />
      </SetupStep>
    );
  }
  if (host) {
    return <Guide key={host} host={mcpHost(host)} next={setup.afterAi} onPick={pickHost} />;
  }
  return (
    <SetupStep key="pick" title="Connect your AI" line="It builds your site. You just ask.">
      <Apps onPick={pickHost} />
      {/* OS5: on an install with the Terminal, Claude Code or Codex in the terminal here builds it instead. */}
      <div className="empty:hidden">
        <TerminalStart />
      </div>
      <SetupSkip to={setup.afterAi}>Skip for now</SetupSkip>
    </SetupStep>
  );
}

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
              className="group flex w-full flex-col items-center gap-3.5 rounded-2xl border border-border bg-card px-2 pt-7 pb-5 text-[0.9375rem] font-medium transition-[translate,border-color,box-shadow] duration-300 ease-smooth outline-none hover:-translate-y-0.5 hover:border-foreground/30 hover:shadow-(--elevation-low) focus-visible:ring-4 focus-visible:ring-ring/15 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              <AppLogo host={host} className="size-10" />
              {host.name}
            </button>
          </li>
        ))}
      </ul>
      <ul aria-label="Other apps" className="flex flex-wrap gap-2">
        {MCP_HOSTS.filter((host) => host.group === 'other').map((host) => (
          <li key={host.id} className="flex-1">
            <button
              type="button"
              onClick={() => onPick(host.id)}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-medium whitespace-nowrap transition-colors duration-200 outline-none hover:border-foreground/30 focus-visible:ring-4 focus-visible:ring-ring/15"
            >
              <AppLogo host={host} className="size-4.5" />
              {host.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One app's steps, each with its own button. The page turns by itself once the app connects. */
function Guide({
  host,
  next,
  onPick,
}: {
  host: McpHost;
  next: string;
  onPick: (id: McpHostId | null) => void;
}) {
  return (
    <SetupStep
      before={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-3 text-muted-foreground"
          onClick={() => onPick(null)}
        >
          <ArrowLeft aria-hidden /> All apps
        </Button>
      }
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
    >
      <SetupCard>
        <ol className="flex flex-col gap-5">
          {mcpHostSteps(host, mcpUrl(), env.VITE_APP_ENV === 'production').map((step, index) => (
            <li key={step.text} className="flex gap-3">
              <span
                aria-hidden
                className="grid size-7 shrink-0 place-items-center rounded-full bg-mist text-[0.8125rem] font-semibold"
              >
                {index + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
                <div className="flex items-start gap-3">
                  <p className="min-w-0 flex-1 text-[0.9375rem] leading-snug">
                    {/* There's no project to pick yet. */}
                    {step.text.replace('this project', 'all projects')}
                  </p>
                  {step.href && (
                    <Button asChild size="sm" className="-mt-1 shrink-0">
                      <a href={step.href} target="_blank" rel="noreferrer">
                        Open <ArrowUpRight aria-hidden />
                      </a>
                    </Button>
                  )}
                </div>
                {step.copy && (
                  <div className="flex items-center gap-2 rounded-xl bg-mist py-1.5 pr-1.5 pl-3.5">
                    <code className="min-w-0 flex-1 font-mono text-[0.8125rem] break-all">
                      {step.copy}
                    </code>
                    <CopyButton value={step.copy} className="shrink-0" />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className="flex items-center justify-between gap-3 border-t border-border pt-4 text-sm text-muted-foreground">
          <output className="flex items-center gap-2">
            <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
            Waiting for {host.name}…
          </output>
          <Link
            to="/help/connect-ai-tools"
            className="underline-offset-4 hover:text-foreground hover:underline"
          >
            Help
          </Link>
        </div>
      </SetupCard>
      <SetupSkip to={next}>Skip for now</SetupSkip>
    </SetupStep>
  );
}
