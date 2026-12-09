import { PRODUCT_NAME } from '@repo/shared';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

export function BrandMark({ to = '/', className }: { to?: string; className?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        'group/brand inline-flex items-center gap-2 rounded-full font-heading text-lg font-bold tracking-tight outline-none focus-visible:ring-4 focus-visible:ring-ring/20',
        className,
      )}
    >
      <span
        aria-hidden
        className="relative inline-flex size-7 items-center justify-center gap-[3px] [border-radius:58%_42%_48%_52%/52%_48%_52%_48%] bg-primary pb-0.5 group-hover/brand:motion-safe:animate-wiggle"
      >
        <span className="h-1.5 w-1 rounded-full bg-paper motion-safe:animate-blink" />
        <span className="h-1.5 w-1 rounded-full bg-paper motion-safe:animate-blink" />
      </span>
      {PRODUCT_NAME}
    </Link>
  );
}
