import type { CapabilityId } from '@repo/shared/app';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { CAPABILITY_ICONS } from '@/features/capabilities/capability-icons';
import { cn } from '@/lib/utils';

/**
 * BUILD-DEPTH-PLAN BD4.2: the project panel's empty state: an icon tile (the capability's colored icon), a line, a hint and an
 * optional action, on a
 * rounded card with a soft border (like the settings cards), always centered in the room the page leaves it (under a
 * page's header and tabs too). The pages are columns that fill the panel's height (SitePanel), so `flex-1` here is that
 * room.
 */
export function PanelEmpty({
  capability,
  icon: Icon,
  mark,
  title,
  description,
  action,
  className,
}: {
  /** The capability this page belongs to: its colored icon, the same as in the panel's sidebar. */
  capability?: CapabilityId;
  /** Pages outside a capability (the Code view): a line icon, tinted blue. */
  icon?: LucideIcon;
  /** An integration's page: its own logo. */
  mark?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div
        className={cn(
          'flex w-full max-w-lg animate-rise flex-col items-center gap-4 rounded-2xl border border-foreground/[0.08] bg-card px-8 py-14 text-center shadow-[0_1px_2px_rgb(46_53_64/0.04)] dark:shadow-none',
          className,
        )}
      >
        <span className="flex size-14 items-center justify-center rounded-2xl border border-foreground/[0.08] bg-foreground/[0.03]">
          {capability ? (
            <img
              src={CAPABILITY_ICONS[capability]}
              alt=""
              aria-hidden
              width={28}
              height={28}
              draggable={false}
              className="size-7 select-none"
            />
          ) : mark ? (
            mark
          ) : Icon ? (
            <Icon aria-hidden className="size-6 text-signature-soft-foreground" />
          ) : null}
        </span>
        <div className="flex flex-col gap-1.5">
          <p className="text-base font-semibold tracking-tight">{title}</p>
          {description && (
            <p className="max-w-sm text-[15px] text-pretty text-muted-foreground">{description}</p>
          )}
        </div>
        {action && <div className="mt-1">{action}</div>}
      </div>
    </div>
  );
}
