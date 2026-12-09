import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const toneClasses: Record<StatusTone, { pill: string; dot: string }> = {
  neutral: { pill: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground' },
  info: { pill: 'bg-brand-soft text-brand-soft-foreground', dot: 'bg-primary' },
  success: { pill: 'bg-success-soft text-success-soft-foreground', dot: 'bg-success' },
  warning: { pill: 'bg-warning-soft text-warning-soft-foreground', dot: 'bg-warning' },
  danger: { pill: 'bg-destructive/10 text-destructive', dot: 'bg-destructive' },
};

interface StatusPillProps {
  tone?: StatusTone;
  /** Pulsing dot for in-progress states (publishing, checking DNS). */
  pulse?: boolean;
  children: ReactNode;
  className?: string;
}

export function StatusPill({
  tone = 'neutral',
  pulse = false,
  children,
  className,
}: StatusPillProps) {
  const classes = toneClasses[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap transition-colors duration-500',
        classes.pill,
        className,
      )}
    >
      <span aria-hidden className="relative flex size-1.5">
        {pulse && (
          <span
            className={cn('absolute inset-0 rounded-full motion-safe:animate-ping', classes.dot)}
          />
        )}
        <span className={cn('relative size-1.5 rounded-full', classes.dot)} />
      </span>
      {children}
    </span>
  );
}
