import type { LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

// The geometry the lens is placed by (px), matching the item classes below. A folded item is px-1.5 around a 14 px
// icon; the open one is pl-2 pr-2.5 around the icon, a 6 px gap and its name; a name-only item is px-3 around it.
const TRACK_PAD = 2;
const GAP = 2;
const FOLDED = 26;
const OPEN_CHROME = 38;
const TEXT_CHROME = 24;
// The lens is a touch wider than its item on each side, like glass set on the track.
const LENS_BULGE = 1;

export interface LensSwitcherItem<T extends string> {
  value: T;
  /** Shown beside the icon when the item is selected; always shown on an item without an icon. */
  label: string;
  /** The tooltip (on icon items) and the accessible name. */
  hint: string;
  /** Without one, the item is its name alone (a period, a filter). */
  Icon?: LucideIcon;
  /** A link (the desktop views are routes); otherwise a button handled by `onSelect`. */
  to?: string;
  /** Drawn over the icon, like the preview's "something changed" dot. */
  marker?: ReactNode;
}

/** Each name's full width. scrollWidth reads it even while the name is folded away; again once the web font is in. */
function useLabelWidths(labels: string[]) {
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const [widths, setWidths] = useState<number[] | null>(null);
  const key = labels.join('|');
  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      if (live) setWidths(labels.map((_, index) => refs.current[index]?.scrollWidth ?? 0));
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { refs, widths };
}

/**
 * The builder's switchers: the views on desktop (Preview, Code, More) and phones (Chat, Preview, Code, More), and a
 * capability's data (Preview | Live, DataEnvSwitch), and name-only choices (a period, a filter). A slim track, and
 * the selected item under a lens of tinted glass (the `signature-soft` look) taller than the track, a little
 * magnified. Icon items fold to their icon unless selected; name-only items always show their name. The lens slides
 * to the selected item while its name opens: both are placed from the same widths, so they land together.
 */
export function LensSwitcher<T extends string>({
  items,
  value,
  onSelect,
  label,
  tabs = false,
  className,
}: {
  items: LensSwitcherItem<T>[];
  value: T;
  onSelect?: (value: T) => void;
  /** The group's accessible name. */
  label: string;
  /** Phones: tab buttons (`role="tablist"`). */
  tabs?: boolean;
  className?: string;
}) {
  const activeIndex = items.findIndex((item) => item.value === value);
  const { refs: labelRefs, widths } = useLabelWidths(items.map((item) => item.label));
  const widthOf = (index: number) => {
    const name = widths?.[index] ?? 0;
    if (!items[index]!.Icon) return TEXT_CHROME + name;
    return index === activeIndex ? OPEN_CHROME + name : FOLDED;
  };
  const lens =
    widths && activeIndex >= 0
      ? {
          left:
            TRACK_PAD +
            items.slice(0, activeIndex).reduce((sum, _, index) => sum + widthOf(index) + GAP, 0) -
            LENS_BULGE,
          width: widthOf(activeIndex) + LENS_BULGE * 2,
        }
      : null;

  // Links are navigation; buttons that aren't tabs are a group of choices.
  const isNav = !tabs && items.some((item) => item.to);
  const Group = isNav ? 'nav' : 'div';

  return (
    <Group
      aria-label={label}
      role={tabs ? 'tablist' : isNav ? undefined : 'group'}
      className={cn('relative flex h-7 shrink-0 items-center gap-0.5 px-0.5', className)}
    >
      {/* The track: lower than the lens, so the lens stands out above and below it. */}
      <span
        aria-hidden
        className="absolute inset-x-0 inset-y-0.5 rounded-full bg-foreground/[0.04] ring-1 ring-foreground/10"
      />
      {lens && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 rounded-full bg-signature-soft shadow-signature-soft ring-1 ring-signature-soft-ring backdrop-blur-[2px] backdrop-saturate-150 transition-[transform,width] duration-500 ease-spring"
          style={{ transform: `translateX(${lens.left}px)`, width: lens.width }}
        />
      )}
      {items.map((item, index) => {
        const active = index === activeIndex;
        const textOnly = !item.Icon;
        // Name-only items always show their name; icon items only when selected.
        const open = textOnly || active;
        const itemClass = cn(
          'relative z-10 flex h-7 pressable items-center justify-center rounded-full text-xs font-semibold transition-[color,padding] duration-500 ease-spring',
          // BQ11.10: a 40 px tap area on touch screens, grown outward at the ends so no item takes another's taps.
          'pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2',
          index === 0
            ? 'pointer-coarse:after:right-0 pointer-coarse:after:-left-4'
            : index === items.length - 1
              ? 'pointer-coarse:after:-right-4 pointer-coarse:after:left-0'
              : 'pointer-coarse:after:inset-x-0',
          textOnly ? 'px-3' : active ? 'pr-2.5 pl-2' : 'px-1.5',
          active ? 'text-signature-soft-foreground' : 'text-muted-foreground hover:text-foreground',
        );
        const content = (
          <>
            <span
              className={cn(
                'flex items-center transition-transform duration-500 ease-spring',
                active && 'scale-[1.08]',
              )}
            >
              {item.Icon && <item.Icon aria-hidden className="size-3.5 shrink-0" />}
              <span
                ref={(el) => {
                  labelRefs.current[index] = el;
                }}
                aria-hidden
                className={cn(
                  'overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-500 ease-spring',
                  open ? 'opacity-100' : 'opacity-0',
                  open && !textOnly ? 'ml-1.5' : 'ml-0',
                )}
                style={{ maxWidth: open ? (widths?.[index] ?? 'none') : 0 }}
              >
                {item.label}
              </span>
            </span>
            {item.marker}
          </>
        );
        const control = item.to ? (
          <Link
            to={item.to}
            aria-label={item.hint}
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelect?.(item.value)}
            className={itemClass}
          >
            {content}
          </Link>
        ) : (
          <button
            type="button"
            role={tabs ? 'tab' : undefined}
            aria-selected={tabs ? active : undefined}
            aria-pressed={tabs ? undefined : active}
            aria-label={item.hint}
            onClick={() => onSelect?.(item.value)}
            className={itemClass}
          >
            {content}
          </button>
        );
        // A name on show needs no tooltip.
        if (textOnly) return <Fragment key={item.value}>{control}</Fragment>;
        return (
          <Tooltip key={item.value}>
            <TooltipTrigger asChild>{control}</TooltipTrigger>
            <TooltipContent>{item.hint}</TooltipContent>
          </Tooltip>
        );
      })}
    </Group>
  );
}
