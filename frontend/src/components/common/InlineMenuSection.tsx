import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/**
 * A menu row that opens its options in place, under it, instead of a side menu. For phones: a side menu has no room
 * beside a menu that already fills most of the screen, and gets cut off.
 */
export function InlineMenuSection({
  icon,
  label,
  trailing,
  children,
}: {
  icon: ReactNode;
  label: string;
  /** Shown before the chevron, e.g. the credits left. */
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <DropdownMenuItem
        aria-expanded={open}
        onSelect={(event) => {
          // Keep the menu open: the row only shows or hides its options.
          event.preventDefault();
          setOpen((value) => !value);
        }}
      >
        {icon}
        <span className="flex-1">{label}</span>
        {trailing}
        <ChevronRight
          aria-hidden
          className={cn(
            'text-muted-foreground transition-transform duration-300 ease-smooth motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
      </DropdownMenuItem>
      {open && (
        <div className="ml-3 animate-in border-l border-separator pl-1 duration-200 fade-in-0 slide-in-from-top-1">
          {children}
        </div>
      )}
    </>
  );
}
