import { hostForClient, type McpHost, MCP_HOSTS, type McpHostId, mcpHost } from '@repo/shared/mcp';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { rememberConnecting, saveOwnerRequest } from '@/features/mcp/api';
import { AppLogo } from '@/features/mcp/AppLogo';
import { HostGuide } from '@/features/mcp/HostGuide';
import { SetupLink, SetupStep } from '@/features/onboarding/SetupStep';
import { useSetupContext } from '@/features/onboarding/use-setup';
import { TerminalStart } from '@/features/terminal/TerminalStart';
import { cn } from '@/lib/utils';

/**
 * Connect the AI you already use: right after sign-up (you, 2026-12-07; in steps since 2026-12-23), or skip; and later,
 * from a project or the account page, for one more app. A
 * description typed on the landing page before signing up waits here for the AI (saved to the account; it reads it with
 * `read_messages`).
 */
export function Component() {
  const { setup, host, pickHost } = useSetupContext();
  const { request, visit } = setup;
  const projectId = visit?.projectId;
  useEffect(() => {
    if (projectId) rememberConnecting(projectId);
  }, [projectId]);
  useEffect(() => {
    if (request) void saveOwnerRequest(request).catch(() => undefined);
  }, [request]);

  const { apps } = setup;
  if (apps.length > 0) {
    return (
      <SetupStep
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
  const skip = { label: visit ? 'Cancel' : 'Skip for now', to: setup.afterAi };
  if (host) {
    return <Guide key={host} host={mcpHost(host)} skip={skip} allProjects={!projectId} />;
  }
  return (
    <SetupStep
      link={<SetupLink />}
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

/** One app's guide, a step at a time. The page turns by itself once the app connects. */
function Guide({
  host,
  skip,
  allProjects,
}: {
  host: McpHost;
  skip: { label: string; to: string };
  allProjects: boolean;
}) {
  const { pickHost, guideAt, setGuideAt } = useSetupContext();
  // The web apps connect from their own servers, which can't reach an address on this computer (a dev run, or a fresh
  // self-hosted install): said before the owner follows the steps for nothing.
  const outOfReach =
    host.group === 'card' && ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const other: McpHostId | null = outOfReach ? 'claude-code' : host.limits ? 'claude' : null;
  return (
    <SetupStep
      link={<SetupLink logo={<AppLogo host={host} className="size-8" />} />}
      title={`Connect ${host.name}`}
      line={
        other && (
          <>
            {outOfReach ? `${host.name} can’t reach localhost.` : host.limits}{' '}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-4"
              onClick={() => pickHost(other)}
            >
              Use {mcpHost(other).name}
            </button>
          </>
        )
      }
      back={{ label: 'All apps', onClick: () => pickHost(null) }}
      skip={skip}
    >
      <HostGuide host={host} at={guideAt} onAt={setGuideAt} allProjects={allProjects} />
      <Link
        to="/help/connect-ai-tools"
        className="-mt-3 self-start text-[0.9375rem] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Need help?
      </Link>
    </SetupStep>
  );
}
