import { PRODUCT_NAME } from '@repo/shared';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

/** The brand on the public pages: the app's little blob with eyes, set in the public pages' type. */
export function MarketingBrand({ className }: { className?: string }) {
  return (
    <Link
      to="/"
      className={cn(
        'group/brand inline-flex items-center gap-2 rounded-full text-[1.0625rem] font-semibold tracking-[-0.02em] outline-none focus-visible:ring-4 focus-visible:ring-ring/15',
        className,
      )}
    >
      <span
        aria-hidden
        className="relative inline-flex size-7 items-center justify-center gap-[3px] [border-radius:58%_42%_48%_52%/52%_48%_52%_48%] bg-ink pb-0.5 group-hover/brand:motion-safe:animate-wiggle"
      >
        <span className="h-1.5 w-1 rounded-full bg-paper motion-safe:animate-blink" />
        <span className="h-1.5 w-1 rounded-full bg-paper motion-safe:animate-blink" />
      </span>
      {PRODUCT_NAME}
    </Link>
  );
}
