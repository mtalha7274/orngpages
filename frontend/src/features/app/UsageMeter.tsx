import type { AppUsageMeter } from '@repo/shared/app';
import { APP_EMAIL_OVERAGE_CREDITS, creditsLabel } from '@repo/shared/plans';
import { useQuery } from '@tanstack/react-query';
import { UsageRing } from '@/components/ui/usage-ring';
import { useSingleOwner } from '@/features/platform/api';
import { useProject } from '@/features/projects/use-project';
import type { DataEnv } from './api';
import { formatBytes } from './files-api';
import { appUsageQuery } from './usage-api';
import { cn } from '@/lib/utils';

type Kind = 'records' | 'accounts' | 'storage' | 'emails';

/** What a full allowance stops, said where the owner looks when it does. */
const FULL: Record<Kind, Record<DataEnv, string>> = {
  records: {
    preview: 'Delete some test data to add more.',
    live: "Visitors' data still saves. To add more yourself, delete some or upgrade.",
  },
  accounts: {
    preview: 'Remove a test account to make room.',
    // OFFER-PLAN OF6.6: live sign-ups go on past the allowance.
    live: 'New people can still sign up. Upgrade for more room.',
  },
  storage: {
    preview: 'Delete some files to upload more.',
    live: 'New uploads stop until you delete some files or upgrade.',
  },
  emails: {
    preview: '',
    live: `Each email past it uses ${APP_EMAIL_OVERAGE_CREDITS} credits. Sign-in emails never stop.`,
  },
};

const NOUN: Record<Kind, string> = {
  records: 'records',
  accounts: 'users',
  storage: 'file storage',
  emails: 'app emails this month',
};

function amount(kind: Kind, value: number): string {
  return kind === 'storage' ? (formatBytes(value) ?? '0 B') : value.toLocaleString('en-US');
}

/**
 * OFFER-PLAN OF4: how much of one allowance this data env holds, as a small ring with the numbers beside it (the
 * numbers hide on narrow panels; the tooltip has them and what the limit means). The ring is `UsageRing` (MB2.1).
 */
export function UsageMeter({
  kind,
  env,
  className,
}: {
  kind: Kind;
  env: DataEnv;
  className?: string;
}) {
  const project = useProject();
  const usage = useQuery(appUsageQuery(project.id, env));
  const singleOwner = useSingleOwner();
  if (!usage.data) {
    return null;
  }
  // OFFER-PLAN OF3.3: emails are the whole account's, live only (the preview sends none).
  const meter: (AppUsageMeter & { debt?: number }) | null =
    kind === 'emails' ? usage.data.emails : usage.data[kind];
  if (!meter) {
    return null;
  }
  const debt = meter.debt ?? 0;
  const format = (value: number) => amount(kind, value);
  const used = format(meter.used);
  // OPEN-SOURCE-PLAN OS1.4: no limit (a single-owner install): only what's there, no ring.
  if (meter.limit === null) {
    const what =
      kind === 'storage'
        ? `${used} of uploads`
        : kind === 'emails'
          ? `${used} emails this month`
          : `${used} ${env === 'preview' && kind === 'accounts' ? 'test accounts' : NOUN[kind]}`;
    return (
      <span
        className={cn('hidden text-xs text-muted-foreground tabular-nums @lg:inline', className)}
      >
        {what}
      </span>
    );
  }
  const full = meter.used >= meter.limit;
  const limit = format(meter.limit);
  const phrase =
    kind === 'storage'
      ? `${used} of ${limit} used by uploads${env === 'live' ? ' across your projects' : ''}`
      : kind === 'emails'
        ? `${used} of ${limit} emails your apps sent this month, across your projects`
        : `${used} of ${limit} ${env === 'preview' && kind === 'accounts' ? 'test accounts' : NOUN[kind]}`;

  return (
    <UsageRing
      used={meter.used}
      limit={meter.limit}
      label={`${env === 'preview' ? 'Preview' : 'Live'} ${NOUN[kind]}`}
      format={format}
      alert={debt > 0}
      className={className}
      textClassName="hidden @lg:inline"
      tip={
        <>
          {env === 'preview'
            ? `Preview test data: ${phrase}. The same on every plan, and never published.`
            : singleOwner
              ? `${phrase}, the limit set for this install.`
              : `${phrase} on your plan.`}
          {full
            ? ` ${singleOwner && kind === 'storage' ? 'New uploads stop until you delete some files.' : FULL[kind][env]}`
            : ''}
          {debt > 0
            ? ` Sent with no credits left: ${creditsLabel(debt)}, taken from your next credits.`
            : ''}
        </>
      }
    />
  );
}
