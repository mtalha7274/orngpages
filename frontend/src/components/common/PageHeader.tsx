import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  backTo?: { to: string; label: string };
  className?: string;
}

export function PageHeader({ title, description, actions, backTo, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        'flex animate-rise flex-col gap-4 sm:flex-row sm:items-end sm:justify-between',
        className,
      )}
    >
      <div className="min-w-0">
        {backTo && (
          <Link
            to={backTo.to}
            className="group/back mb-3 inline-flex items-center gap-1 rounded-full text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft
              aria-hidden
              className="size-4 transition-transform duration-500 ease-spring group-hover/back:-translate-x-1"
            />
            {backTo.label}
          </Link>
        )}
        {/* tabIndex lets route-change focus management land here */}
        <h1 tabIndex={-1} className="text-3xl font-bold outline-none sm:text-[2.125rem]">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 text-[0.9375rem] text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
