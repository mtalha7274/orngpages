import { ASSISTANT_PRODUCT_NAME, type AccountProduct, PRODUCT_NAME } from '@repo/shared';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from './ui';

/** The owner dashboard's blob with eyes (frontend BrandMark), so the admin reads as the same product. */
export function BlobMark({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden
      className={cx(
        'relative inline-flex shrink-0 items-center justify-center gap-[3px] [border-radius:58%_42%_48%_52%/52%_48%_52%_48%] bg-slate pb-0.5',
        size === 'lg' ? 'size-11 gap-1' : 'size-7',
      )}
    >
      <span className={cx('rounded-full bg-paper', size === 'lg' ? 'h-2.5 w-1.5' : 'h-1.5 w-1')} />
      <span className={cx('rounded-full bg-paper', size === 'lg' ? 'h-2.5 w-1.5' : 'h-1.5 w-1')} />
    </span>
  );
}

/**
 * OrngBot's mark, as its app draws it (assistant-app Mark): OrngPages' blob in citrus with a speech tail and a leaf.
 * The admin has no citrus in its palette, so the two colours are written here.
 */
export function BotMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cx('size-7 shrink-0', className)}>
      <path
        d="M16 2.5c7.6 0 13.5 5.4 13.5 13.2 0 7.9-6 13.8-13.9 13.8-2.3 0-4.4-.5-6.2-1.4L3 30.4l3.2-4.7C3.9 23.3 2.5 20 2.5 16.2 2.5 8.3 8.5 2.5 16 2.5z"
        fill="#ff7417"
      />
      <path d="M6 12c1-4 5-7.5 10-7.5-4 1.2-7.3 4-8.6 8z" fill="#fff" fillOpacity={0.14} />
      <path d="M18.6 3.4c.7-2.3 2.8-3.6 5.3-3.2-.6 2.3-2.7 3.6-5.3 3.2z" fill="#2f9a63" />
      <rect x={10.4} y={10.8} width={3.6} height={6.6} rx={1.8} fill="#fff" />
      <rect x={18} y={10.8} width={3.6} height={6.6} rx={1.8} fill="#fff" />
    </svg>
  );
}

const PRODUCTS: { id: AccountProduct; name: string }[] = [
  { id: 'pages', name: PRODUCT_NAME },
  { id: 'bot', name: ASSISTANT_PRODUCT_NAME },
];

function ProductMark({ product }: { product: AccountProduct }) {
  return product === 'bot' ? <BotMark /> : <BlobMark />;
}

/**
 * The sidebar's product menu: OrngPages or OrngBot, each with its own pages (you, 2026-12-07). Closes on a choice,
 * Escape or a click outside.
 */
export function ProductSwitcher({
  product,
  onChange,
  compact = false,
}: {
  product: AccountProduct;
  onChange: (product: AccountProduct) => void;
  /** The phone header: smaller, without the Admin badge. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const current = PRODUCTS.find((item) => item.id === product)!;

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${current.name} admin. Switch product`}
        onClick={() => setOpen((value) => !value)}
        className={cx(
          'flex w-full items-center gap-2.5 rounded-2xl text-left font-heading font-bold tracking-tight transition-colors hover:bg-mist',
          compact ? 'px-1.5 py-1 text-base' : 'px-2.5 py-2 text-lg',
        )}
      >
        <ProductMark product={product} />
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate">{current.name}</span>
          {!compact && (
            <span className="font-sans text-[11px] font-semibold tracking-normal text-muted">
              Admin
            </span>
          )}
        </span>
        <ChevronsUpDown className="ml-auto size-4 shrink-0 text-muted" aria-hidden />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Product"
          className={cx(
            'border-line/70 bg-panel absolute z-50 mt-1.5 w-full min-w-52 rounded-2xl border p-1.5 shadow-elevated',
            'origin-top transition-[opacity,scale] duration-150 ease-out starting:scale-95 starting:opacity-0',
          )}
        >
          {PRODUCTS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={item.id === product}
              onClick={() => {
                setOpen(false);
                if (item.id !== product) onChange(item.id);
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm font-semibold hover:bg-mist"
            >
              <ProductMark product={item.id} />
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {item.id === product && <Check className="size-4 text-slate" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
