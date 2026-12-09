import type { AgentUIMessage } from '@repo/shared/agent';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { publishReadinessQuery } from '@/features/publish/api';

/** The checks worth the owner's attention at the end of a build; SEO and alt text stay in the publish dialog. */
const SHOWN = /^(SAMPLE_RECORDS|STORE_|PLACEHOLDER_|NO_CONTACT_INFO)/;

/**
 * CHAT-PANEL-PLAN CP4.2: what the owner still has to do before publishing, from the publish check (not from the
 * AI), each line a link to where it's done. Shown under the latest reply when that turn changed the project. It
 * sends nothing and costs nothing.
 */
export function BeforePublish({ message }: { message: AgentUIMessage }) {
  const { projectId = '' } = useParams();
  const changed = message.parts.some(
    (part) => part.type === 'data-step' && part.data.status === 'done' && part.data.changeSetId,
  );
  const readiness = useQuery({
    ...publishReadinessQuery(projectId),
    enabled: changed && projectId !== '',
  });
  const items = (readiness.data?.warnings ?? [])
    .filter((warning) => SHOWN.test(warning.code))
    .slice(0, 4);
  if (!changed || items.length === 0) {
    return null;
  }
  const base = `/projects/${projectId}`;
  const target = (code: string): string | null => {
    if (code.startsWith('STORE_')) {
      return null;
    }
    if (code === 'SAMPLE_RECORDS') {
      // Products are records like any other since the store went (STORE-REMOVAL-PLAN SX2).
      return `${base}/database`;
    }
    return null;
  };
  return (
    <div className="w-full animate-pop rounded-xl border border-border/80 px-3 py-2.5 text-[13px]">
      <p className="mb-1 font-medium">Before you publish</p>
      <ul className="flex flex-col">
        {items.map((warning) => {
          const to = target(warning.code);
          return (
            <li key={`${warning.code}-${warning.message}`} className="flex items-start gap-2 py-1">
              <span className="min-w-0 flex-1 text-foreground/85">{warning.message}</span>
              {warning.code.startsWith('STORE_') && (
                <span className="text-xs text-muted-foreground">
                  Ask in chat to update store settings.
                </span>
              )}
              {to && (
                <Link
                  to={to}
                  className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  Open
                  <ArrowRight aria-hidden className="size-3" />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
