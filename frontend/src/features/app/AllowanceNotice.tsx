import type { AppUsage } from '@repo/shared/app';
import { APP_EMAIL_OVERAGE_CREDITS, creditsLabel } from '@repo/shared/plans';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSingleOwner } from '@/features/platform/api';
import { formatBytes } from './files-api';
import { appUsageQuery } from './usage-api';

type Notice = { key: string; text: string; to: string; action: string };

function readDismissed(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // Private windows: the notice just comes back next time.
  }
}

const count = (n: number) => n.toLocaleString('en-US');

/** The one notice worth showing, most pressing first: email debt, then anything full, then anything at 80%. Limits
 * that are null (none, a single-owner install's, OPEN-SOURCE-PLAN OS1.4) never show; `plans` is false there, so a
 * full storage points at its files, not at plans. */
function pickNotice(projectId: string, usage: AppUsage, plans: boolean): Notice | null {
  const cloud = `/projects/${projectId}`;
  const emails = usage.emails;
  if (emails && emails.debt > 0) {
    return {
      key: `debt`,
      text: `Your apps sent emails after your credits ran out: ${creditsLabel(emails.debt)}, taken from your next credits.`,
      to: '/billing',
      action: 'Get credits',
    };
  }
  const items: {
    kind: string;
    used: number;
    limit: number | null;
    full: string;
    near: string;
    to: string;
  }[] = [
    {
      kind: 'records',
      used: usage.records.used,
      limit: usage.records.limit,
      full: `Your app holds ${count(usage.records.used)} of ${count(usage.records.limit ?? 0)} database records. Your users can keep adding; you can't add more yourself.`,
      near: `Your app is at ${count(usage.records.used)} of ${count(usage.records.limit ?? 0)} database records.`,
      to: `${cloud}/database`,
    },
    {
      kind: 'accounts',
      used: usage.accounts.used,
      limit: usage.accounts.limit,
      full: `Your app has ${count(usage.accounts.used)} users, past the ${count(usage.accounts.limit ?? 0)} your plan includes. New people can still sign up.`,
      near: `Your app has ${count(usage.accounts.used)} of ${count(usage.accounts.limit ?? 0)} users.`,
      to: `${cloud}/users`,
    },
    {
      kind: 'storage',
      used: usage.storage.used,
      limit: usage.storage.limit,
      full: plans
        ? `File storage is full (${formatBytes(usage.storage.limit ?? 0) ?? ''}). New uploads stop until you delete files or upgrade.`
        : `File storage is full (${formatBytes(usage.storage.limit ?? 0) ?? ''}, the limit set for this install). New uploads stop until you delete files.`,
      near: `File storage is at ${formatBytes(usage.storage.used) ?? '0 B'} of ${formatBytes(usage.storage.limit ?? 0) ?? ''}.`,
      to: `${cloud}/files`,
    },
    ...(emails
      ? [
          {
            kind: 'emails',
            used: emails.used,
            limit: emails.limit,
            full: `Your apps sent this month's ${count(emails.limit ?? 0)} included emails. Each one now uses ${APP_EMAIL_OVERAGE_CREDITS} credits; sign-in emails never stop.`,
            near: `Your apps sent ${count(emails.used)} of this month's ${count(emails.limit ?? 0)} included emails.`,
            to: `${cloud}/users`,
          },
        ]
      : []),
  ];
  const limited = items.filter(
    (item): item is (typeof items)[number] & { limit: number } =>
      item.limit !== null && item.limit > 0,
  );
  const full = limited.find((item) => item.used >= item.limit);
  const near = limited.find((item) => item.used >= item.limit * 0.8);
  const item = full ?? near;
  if (!item) {
    return null;
  }
  return {
    key: `${item.kind}:${full ? 100 : 80}`,
    text: full ? item.full : item.near,
    to: plans && item.kind === 'storage' && full ? '/billing#plans' : item.to,
    action: plans && item.kind === 'storage' && full ? 'See plans' : 'Open Cloud',
  };
}

/**
 * OFFER-PLAN OF3.4 "in the chat": one quiet line above the composer when the live app is at 80% or more of an
 * allowance, or emails are owed (OF5.7). The same moments also send an email (`AllowanceNoticesService`). Each level
 * can be dismissed; a higher one shows again.
 */
export function AllowanceNotice({ projectId }: { projectId: string }) {
  const usage = useQuery({ ...appUsageQuery(projectId, 'live'), retry: false, staleTime: 60_000 });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const plans = !useSingleOwner();
  const notice = usage.data ? pickNotice(projectId, usage.data, plans) : null;
  if (!notice) {
    return null;
  }
  const storageKey = `allowance-notice:${projectId}:${notice.key}`;
  if (dismissed === storageKey || readDismissed(storageKey)) {
    return null;
  }
  return (
    <div className="px-3 pb-1.5">
      <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-2.5 py-2 text-xs text-warning-soft-foreground">
        <span className="flex-1 text-pretty">
          {notice.text}{' '}
          <Link className="font-medium underline underline-offset-4" to={notice.to}>
            {notice.action}
          </Link>
        </span>
        <button
          type="button"
          aria-label="Dismiss"
          className="-m-0.5 rounded-full p-0.5 opacity-70 transition-opacity hover:opacity-100"
          onClick={() => {
            writeDismissed(storageKey);
            setDismissed(storageKey);
          }}
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </p>
    </div>
  );
}
