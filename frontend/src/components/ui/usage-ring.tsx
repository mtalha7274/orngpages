import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** 1.2M, 850K, 5M: big counts said the short way. */
export function compactNumber(value: number): string {
  return compact.format(value);
}

const plainNumber = (value: number) => value.toLocaleString('en-US');

/**
 * OFFER-PLAN OF4, CLONE-IMPORT-PLAN MB2.1: how much of an allowance is used, as a small ring with the numbers beside
 * it and the details in a tooltip. Calm until it's nearly full: amber from 80%, red when full (or `alert`).
 */
export function UsageRing({
  used,
  limit,
  label,
  format = plainNumber,
  text,
  tip,
  alert = false,
  className,
  textClassName,
}: {
  used: number;
  limit: number;
  /** What's counted, for screen readers: "Live records". */
  label: string;
  format?: (value: number) => string;
  /** The words beside the ring; "used / limit" when left out. */
  text?: ReactNode;
  tip: ReactNode;
  /** Red whatever the share (an overdraft). */
  alert?: boolean;
  className?: string;
  textClassName?: string;
}) {
  const share = limit > 0 ? Math.min(1, used / limit) : 1;
  const full = used >= limit;
  const tone =
    full || alert ? 'text-destructive' : share >= 0.8 ? 'text-warning' : 'text-foreground/55';
  const radius = 6;
  const circumference = 2 * Math.PI * radius;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${label}: ${format(used)} of ${format(limit)}`}
          className={cn(
            'flex shrink-0 cursor-default items-center gap-1.5 rounded-full px-2 py-1 text-[11px] text-muted-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            className,
          )}
        >
          <svg aria-hidden viewBox="0 0 16 16" className={cn('size-3.5 -rotate-90', tone)}>
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              className="stroke-foreground/10"
              strokeWidth="2.5"
            />
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - share)}
              className="transition-[stroke-dashoffset] duration-500 ease-smooth"
            />
          </svg>
          <span className={cn(full && 'text-destructive', textClassName)}>
            {text ?? `${format(used)} / ${format(limit)}`}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64 text-pretty">
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}
