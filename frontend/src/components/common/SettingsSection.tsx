import type { ReactNode, Ref } from 'react';
import { cn } from '@/lib/utils';

/**
 * One row of a settings page: the title and a short line on the left, the controls in a soft card on the right
 * (stacked on phones). `danger` tints the card for irreversible actions.
 */
export function SettingsSection({
  id,
  ref,
  title,
  description,
  danger = false,
  className,
  children,
}: {
  id?: string;
  ref?: Ref<HTMLElement>;
  title: string;
  description?: ReactNode;
  danger?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      ref={ref}
      className={cn(
        'grid scroll-mt-24 gap-4 border-t border-border py-9 first:border-t-0 first:pt-2 md:grid-cols-[15rem_minmax(0,1fr)] md:gap-12',
        className,
      )}
    >
      <div>
        <h2 className={cn('text-lg leading-snug', danger && 'text-destructive')}>{title}</h2>
        {description && (
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{description}</p>
        )}
      </div>
      <div
        className={cn(
          'flex flex-col gap-4 rounded-[1.5rem] bg-card p-6 shadow-soft ring-1',
          danger ? 'ring-destructive/25' : 'ring-border',
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** A settings page's opening: a large title and one line under it. */
export function SettingsHeader({ title, description }: { title: string; description?: string }) {
  return (
    <header className="mb-6">
      <h1 tabIndex={-1} className="text-[2.25rem] leading-[1.05] outline-none sm:text-[2.75rem]">
        {title}
      </h1>
      {description && <p className="mt-2 text-muted-foreground">{description}</p>}
    </header>
  );
}
