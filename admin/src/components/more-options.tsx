import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cx } from './ui';

/** A fold that opens and closes with a slide (still with reduced motion). Its content can't be reached while closed. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      className={cx(
        'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * The admin's calm-page rule (you, 2026-12-07): what's used most stays in view; the detailed and rarer settings sit
 * behind this, folded until asked for. One label, a chevron, and the fold.
 */
export function MoreOptions({
  label = 'More options',
  defaultOpen = false,
  className,
  children,
}: {
  label?: string;
  defaultOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        className="flex items-center gap-1 text-[0.8125rem] text-muted hover:text-ink"
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight
          aria-hidden
          className={cx('size-3.5 transition-transform duration-200', open && 'rotate-90')}
        />
        {label}
      </button>
      <Fold open={open}>
        <div className="pt-3">{children}</div>
      </Fold>
    </div>
  );
}
