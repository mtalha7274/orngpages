import { type McpHost, mcpHostSteps } from '@repo/shared/mcp';
import { ExternalLink } from 'lucide-react';
import { CopyButton } from '@/components/common/CopyButton';
import { env } from '@/lib/env';
import { cn } from '@/lib/utils';

/** The MCP endpoint on this host (MCP-SERVER-PLAN 4.1): the dashboard's own origin plus `/mcp`. */
export function mcpUrl(): string {
  return `${window.location.origin}/mcp`;
}

/** Text with a copy button: our address, a command, the ready prompt. */
export function CopyBlock({
  text,
  label = 'Copy',
  mono = true,
}: {
  text: string;
  label?: string;
  /** Code font, for addresses and commands; off for words the owner pastes into a chat. */
  mono?: boolean;
}) {
  return (
    <div className="mt-2 flex items-center gap-1 rounded-lg bg-rail py-1 pr-1 pl-3 ring-1 ring-border">
      <pre
        className={cn(
          'min-w-0 flex-1 overflow-x-auto text-xs whitespace-pre-wrap',
          mono ? 'font-mono' : 'py-1 font-sans leading-relaxed',
        )}
      >
        {text}
      </pre>
      <CopyButton value={text} label={label} iconOnly size="icon-sm" className="shrink-0" />
    </div>
  );
}

/** MCP-FIRST-PLAN MF3.1: one app's steps from `hosts.ts`, numbered, with copy buttons and links. Outside production the
 * server is named `orngpages-dev`, so a dev connection never replaces the real one. */
export function HostSteps({
  host,
  url = mcpUrl(),
  allProjects = false,
}: {
  host: McpHost;
  url?: string;
  /** Right after sign-up there's no project to pick: the approval page then asks for all of them. */
  allProjects?: boolean;
}) {
  return (
    <ol className="space-y-3 text-sm">
      {mcpHostSteps(host, url, env.VITE_APP_ENV === 'production').map((step, index) => (
        <li key={step.text} className="flex gap-2.5">
          <span
            aria-hidden
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium text-muted-foreground ring-1 ring-border"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 pt-px">
            <p className="leading-snug">
              {allProjects ? step.text.replace('this project', 'all projects') : step.text}
              {step.href && (
                <a
                  href={step.href}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-1.5 inline-flex items-center gap-0.5 font-medium whitespace-nowrap text-foreground underline underline-offset-2"
                >
                  Open
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </p>
            {step.copy && <CopyBlock text={step.copy} />}
          </div>
        </li>
      ))}
    </ol>
  );
}
