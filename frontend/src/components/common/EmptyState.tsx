import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex stagger flex-col items-center px-6 py-14 text-center', className)}>
      {Icon && (
        <span className="mb-5 inline-flex size-16 items-center justify-center [border-radius:58%_42%_48%_52%/52%_48%_52%_48%] bg-mist text-slate motion-safe:animate-blob">
          <Icon aria-hidden className="size-7 motion-safe:animate-float" />
        </span>
      )}
      <h2 className="text-xl font-semibold">{title}</h2>
      {description && (
        <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">{description}</p>
      )}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
