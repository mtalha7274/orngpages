import type { AppScreenBlock } from './types';

/**
 * BUILDER-ENHANCEMENTS EN20: the app screen blocks, starting pieces for the screens apps are made of (a list people
 * search, one record, a person's profile, a deck of cards to swipe, the conversations, a table of records and the
 * numbers above it). Every app look ships them in `src/components/app/` beside its frame (`packs/app-shared.ts`). Each
 * takes its records as props, so the page reads them with the kit's hooks (`useRecords`, `useRecord`) and passes them
 * in: one piece fits any collection. Written only with the theme's tokens, so they take each look's colours, fonts and
 * corners. They import only react, @orngpages/site-kit, lucide-react and the project's own files.
 */

const SEARCH_LIST = `import { Fragment, useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import LoadingList from './LoadingList';

export interface ListFilter<T> {
  id: string;
  label: string;
  /** Whether an item shows under this filter. */
  test: (item: T) => boolean;
}

const chip = (active: boolean) =>
  cn(
    'h-8 shrink-0 rounded-full border px-3.5 text-sm font-medium transition-colors duration-150',
    active
      ? 'border-primary bg-primary text-primary-foreground'
      : 'border-border bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground',
  );

/**
 * A list people look through: a search field, optional filter chips, then the items that match. With layout "rows"
 * renderItem returns a ListItem (they sit in one bordered list); with "grid" it returns a card (a PhotoCard), two or
 * three a row. The search matches every word against what searchText gives for an item (its name, a city, its tags).
 */
export default function SearchList<T>({
  items,
  getKey,
  searchText,
  renderItem,
  filters,
  layout = 'rows',
  loading = false,
  placeholder = 'Search',
  empty,
}: {
  items: T[];
  getKey: (item: NoInfer<T>) => string;
  searchText: (item: NoInfer<T>) => string;
  renderItem: (item: NoInfer<T>) => ReactNode;
  /** Often built with .map(), which TypeScript checks before it knows T, so a filter's item is loosely typed. */
  filters?: ListFilter<any>[];
  layout?: 'rows' | 'grid';
  /** True only before the first records arrive. */
  loading?: boolean;
  placeholder?: string;
  /** Shown when there are no items at all: an EmptyState with the action that adds the first. */
  empty?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [filterId, setFilterId] = useState<string | null>(null);
  const deferred = useDeferredValue(query.trim());
  const shown = useMemo(() => {
    const words = deferred.toLowerCase().split(' ').filter(Boolean);
    const filter = filters?.find((entry) => entry.id === filterId);
    return items.filter((item) => {
      if (filter && !filter.test(item)) return false;
      const text = searchText(item).toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [items, deferred, filterId, filters, searchText]);
  const narrowed = deferred !== '' || filterId !== null;
  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="h-11 pr-10 pl-10 [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        {filters && filters.length > 0 ? (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0">
            <button type="button" aria-pressed={filterId === null} onClick={() => setFilterId(null)} className={chip(filterId === null)}>
              All
            </button>
            {filters.map((filter) => (
              <button
                key={filter.id}
                type="button"
                aria-pressed={filterId === filter.id}
                onClick={() => setFilterId(filterId === filter.id ? null : filter.id)}
                className={chip(filterId === filter.id)}
              >
                {filter.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {loading && items.length === 0 ? (
        <LoadingList />
      ) : items.length === 0 ? (
        (empty ?? null)
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <p className="text-sm text-muted-foreground">{deferred ? 'Nothing matches “' + deferred + '”' : 'Nothing here yet'}</p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-3"
            onClick={() => {
              setQuery('');
              setFilterId(null);
            }}
          >
            Show all
          </Button>
        </div>
      ) : layout === 'grid' ? (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {shown.map((item) => (
            <li key={getKey(item)}>{renderItem(item)}</li>
          ))}
        </ul>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background">
          {shown.map((item) => (
            <Fragment key={getKey(item)}>{renderItem(item)}</Fragment>
          ))}
        </ul>
      )}
      <p aria-live="polite" className="sr-only">
        {narrowed ? shown.length + ' found' : ''}
      </p>
    </div>
  );
}
`;

const DETAIL_VIEW = `import type { ReactNode } from 'react';
import { Link } from '@orngpages/site-kit';
import { ChevronLeft } from 'lucide-react';

export interface DetailFact {
  label: ReactNode;
  value: ReactNode;
}

/**
 * One record on its own screen (a listing, a booking, a job): a back link, a photo, the title and one line, its key
 * facts as quiet tiles, then the body. The actions stay in reach: beside the title on bigger screens, in a bar pinned
 * above the phone tab bar on phones. Read the record with useRecord, or useRecords with useRouteParams, and pass
 * loading while it arrives.
 */
export default function DetailView({
  back,
  title,
  subtitle,
  photo,
  photoAlt,
  badge,
  facts,
  actions,
  loading = false,
  children,
}: {
  /** Where the back link goes and what it says ("Jobs"). */
  back?: { to: string; label: string };
  title: ReactNode;
  subtitle?: ReactNode;
  photo?: string;
  photoAlt?: string;
  badge?: ReactNode;
  facts?: DetailFact[];
  /** One primary Button and at most one quiet one. */
  actions?: ReactNode;
  loading?: boolean;
  children?: ReactNode;
}) {
  return (
    <article className="mx-auto w-full max-w-3xl">
      {back ? (
        <Link
          to={back.to}
          className="-ml-2 mb-4 inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {back.label}
        </Link>
      ) : null}
      {loading ? (
        <div aria-busy="true" aria-label="Loading" className="space-y-5">
          <div className="aspect-[16/10] w-full animate-pulse rounded-2xl bg-muted" />
          <div className="h-7 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="h-16 animate-pulse rounded-xl bg-muted" />
            <div className="h-16 animate-pulse rounded-xl bg-muted" />
            <div className="h-16 animate-pulse rounded-xl bg-muted" />
          </div>
        </div>
      ) : (
        <>
          {photo ? (
            <img src={photo} alt={photoAlt ?? ''} className="mb-6 aspect-[16/10] w-full rounded-2xl object-cover" />
          ) : null}
          <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              {badge ? <div>{badge}</div> : null}
              <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-3xl">{title}</h1>
              {subtitle ? <p className="text-muted-foreground">{subtitle}</p> : null}
            </div>
            {actions ? <div className="hidden shrink-0 items-center gap-2 sm:flex">{actions}</div> : null}
          </header>
          {facts && facts.length > 0 ? (
            <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {facts.map((fact, index) => (
                <div key={index} className="rounded-xl bg-muted px-4 py-3">
                  <dt className="text-xs font-medium text-muted-foreground">{fact.label}</dt>
                  <dd className="mt-1 truncate font-medium tabular-nums">{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {children ? <div className="mt-6 space-y-4 leading-relaxed">{children}</div> : null}
          {actions ? (
            <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 mt-8 flex gap-2 rounded-2xl border border-border bg-background/90 p-2 shadow-lg backdrop-blur sm:hidden [&>*]:flex-1">
              {actions}
            </div>
          ) : null}
        </>
      )}
    </article>
  );
}
`;

const PROFILE_VIEW = `import type { ReactNode } from 'react';

export interface ProfileItem {
  label: ReactNode;
  value: ReactNode;
}

const STAT_COLUMNS = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4'];

/**
 * A person's profile, theirs or someone else's: the photo (or their initials), the name and one line, the actions
 * (Edit profile, Message, Like), up to four numbers, what they wrote about themselves, their interests as chips and
 * the details as quiet rows. children come last: an edit form, their photos.
 */
export default function ProfileView({
  name,
  photo,
  line,
  actions,
  stats,
  about,
  tags,
  details,
  children,
}: {
  name: string;
  photo?: string;
  line?: ReactNode;
  actions?: ReactNode;
  stats?: ProfileItem[];
  about?: ReactNode;
  tags?: string[];
  details?: ProfileItem[];
  children?: ReactNode;
}) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="flex flex-col items-center text-center">
        {photo ? (
          <img src={photo} alt={name} className="size-28 rounded-full object-cover shadow-sm ring-4 ring-background" />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-28 items-center justify-center rounded-full bg-accent font-heading text-3xl font-semibold text-primary"
          >
            {initials}
          </span>
        )}
        <h1 className="mt-4 font-heading text-2xl font-semibold tracking-tight">{name}</h1>
        {line ? <p className="mt-1 text-muted-foreground">{line}</p> : null}
        {actions ? <div className="mt-5 flex flex-wrap justify-center gap-2">{actions}</div> : null}
      </div>
      {stats && stats.length > 0 ? (
        <dl
          className={
            'mt-8 grid divide-x divide-border rounded-2xl border border-border ' +
            STAT_COLUMNS[Math.min(stats.length, 4) - 1]
          }
        >
          {stats.slice(0, 4).map((stat, index) => (
            <div key={index} className="flex flex-col-reverse items-center gap-0.5 px-3 py-4">
              <dt className="text-xs text-muted-foreground">{stat.label}</dt>
              <dd className="font-heading text-xl font-semibold tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {about ? <p className="mt-8 leading-relaxed whitespace-pre-line">{about}</p> : null}
      {tags && tags.length > 0 ? (
        <ul className="mt-6 flex flex-wrap gap-2">
          {tags.map((tag) => (
            <li key={tag} className="rounded-full bg-muted px-3 py-1 text-sm font-medium">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}
      {details && details.length > 0 ? (
        <dl className="mt-8 divide-y divide-border rounded-2xl border border-border">
          {details.map((detail, index) => (
            <div key={index} className="flex items-baseline justify-between gap-4 px-4 py-3">
              <dt className="text-sm text-muted-foreground">{detail.label}</dt>
              <dd className="text-right font-medium">{detail.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children ? <div className="mt-8">{children}</div> : null}
    </div>
  );
}
`;

const SWIPE_DECK = `import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Heart, X } from 'lucide-react';
import { cn } from '../../lib/utils';

export type SwipeDirection = 'like' | 'pass';

/** How far (px) a card must be dragged to count as a swipe. */
const THRESHOLD = 110;
/** How long a card takes to fly off. */
const EXIT_MS = 280;
/** As wide as fits, but on a short phone narrow enough that the card and its buttons sit above the tab bar (the
 * deck measures that once it's on screen; this is the first guess). */
const FIT = 'mx-auto w-full max-w-[min(24rem,max(15rem,calc((100svh_-_18rem)*0.75)))]';

/** The widest the card can be with it and its buttons above the phone tab bar or dock, from where the deck sits. */
function useDeckWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const measure = () => {
      const element = box.current;
      if (!element) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      const bar = document.querySelector('nav[aria-label="App tabs"]');
      const below = bar && getComputedStyle(bar).display !== 'none' ? window.innerHeight - bar.getBoundingClientRect().top : 0;
      // The card is 4:3 tall; under it the buttons and a little air (about 7rem).
      const room = window.innerHeight - top - below - 112;
      setWidth(Math.round(Math.max(240, Math.min(384, room * 0.75))));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return { box, style: width ? { maxWidth: width } : undefined };
}

/**
 * A stack of cards people go through one at a time (people, places, ideas): drag the top card right to like it or
 * left to pass, or use the two buttons or the arrow keys. The card flies off, the next one rises into place, and
 * onSwipe saves the choice (a useMutation create, or a useAction run); if saving fails the card comes back. A card
 * already swiped stays gone when the records re-read. renderCard draws a card's face, usually a DeckPhoto.
 */
export default function SwipeDeck<T>({
  items,
  getKey,
  renderCard,
  onSwipe,
  loading = false,
  empty,
  likeLabel = 'Like',
  passLabel = 'Pass',
}: {
  items: T[];
  getKey: (item: NoInfer<T>) => string;
  renderCard: (item: NoInfer<T>) => ReactNode;
  onSwipe: (item: NoInfer<T>, direction: SwipeDirection) => unknown;
  /** True only before the first records arrive. */
  loading?: boolean;
  /** Shown once every card is swiped. */
  empty?: ReactNode;
  likeLabel?: string;
  passLabel?: string;
}) {
  const [gone, setGone] = useState<string[]>([]);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [leaving, setLeaving] = useState<{ key: string; direction: SwipeDirection; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: number; captured: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const fit = useDeckWidth();
  const deck = items.filter((item) => !gone.includes(getKey(item)));
  const top = deck[0];

  const swipe = (direction: SwipeDirection, y = 0) => {
    if (!top || leaving) return;
    const key = getKey(top);
    setDrag(null);
    setLeaving({ key, direction, y });
    timer.current = window.setTimeout(() => {
      setGone((keys) => [...keys, key]);
      setLeaving(null);
    }, EXIT_MS);
    Promise.resolve()
      .then(() => onSwipe(top, direction))
      .catch(() => {
        window.setTimeout(() => setGone((keys) => keys.filter((entry) => entry !== key)), EXIT_MS);
      });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (leaving || (event.pointerType === 'mouse' && event.button !== 0)) return;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId, captured: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = start.current;
    if (!from || from.id !== event.pointerId) return;
    const x = event.clientX - from.x;
    const y = event.clientY - from.y;
    // A tap stays a tap (links and buttons on the card still work); a drag takes the pointer.
    if (!from.captured) {
      if (Math.abs(x) < 6) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      from.captured = true;
    }
    setDrag({ x, y: y * 0.3 });
  };
  const onPointerEnd = () => {
    const at = drag;
    start.current = null;
    if (at && Math.abs(at.x) > THRESHOLD) {
      swipe(at.x > 0 ? 'like' : 'pass', at.y);
    } else {
      setDrag(null);
    }
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      swipe(event.key === 'ArrowRight' ? 'like' : 'pass');
    }
  };

  if (loading && items.length === 0) {
    return (
      <div ref={fit.box} style={fit.style} aria-busy="true" aria-label="Loading" className={FIT}>
        <div className="aspect-[3/4] w-full animate-pulse rounded-2xl bg-muted" />
        <div className="mt-6 flex justify-center gap-5">
          <span className="size-14 animate-pulse rounded-full bg-muted" />
          <span className="size-16 animate-pulse rounded-full bg-muted" />
        </div>
      </div>
    );
  }
  if (!top) {
    return (
      // A component (an EmptyState) brings its own frame; plain words get the card's outline.
      <div
        ref={fit.box}
        style={fit.style}
        className={cn(
          FIT,
          'flex aspect-[3/4] flex-col justify-center gap-3 text-center text-sm text-muted-foreground',
          empty == null || typeof empty === 'string'
            ? 'items-center rounded-2xl border border-dashed border-border px-8'
            : 'items-stretch',
        )}
      >
        {empty ?? 'You have seen everyone for now.'}
      </div>
    );
  }

  const lean = leaving ? (leaving.direction === 'like' ? THRESHOLD : -THRESHOLD) : (drag?.x ?? 0);
  const likeShown = Math.max(0, Math.min(1, lean / THRESHOLD));
  const passShown = Math.max(0, Math.min(1, -lean / THRESHOLD));
  const cards = deck.slice(0, 3).map((item, index) => ({ item, index }));
  return (
    <div ref={fit.box} style={fit.style} className={cn(FIT, 'select-none')}>
      <div
        role="group"
        aria-roledescription="card stack"
        aria-label={likeLabel + ' or ' + passLabel + ': use the buttons or the arrow keys'}
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="relative aspect-[3/4] w-full rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
      >
        {cards.reverse().map(({ item, index }) => {
          const isTop = index === 0;
          const exiting = isTop && leaving !== null;
          const dragging = isTop && drag !== null && !exiting;
          const depth = leaving ? Math.max(index - 1, 0) : index;
          let transform = 'translateY(' + depth * 14 + 'px) scale(' + (1 - depth * 0.05) + ')';
          if (exiting) {
            const sign = leaving.direction === 'like' ? 1 : -1;
            transform = 'translate(' + sign * 150 + '%, ' + leaving.y + 'px) rotate(' + sign * 22 + 'deg)';
          } else if (dragging) {
            transform = 'translate(' + drag.x + 'px, ' + drag.y + 'px) rotate(' + drag.x / 18 + 'deg)';
          }
          return (
            <div
              key={getKey(item)}
              aria-hidden={!isTop}
              onPointerDown={isTop ? onPointerDown : undefined}
              onPointerMove={isTop ? onPointerMove : undefined}
              onPointerUp={isTop ? onPointerEnd : undefined}
              onPointerCancel={isTop ? onPointerEnd : undefined}
              style={{ transform, opacity: exiting ? 0 : 1 }}
              className={cn(
                'absolute inset-0 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_18px_40px_-18px_rgb(0_0_0/0.35)] will-change-transform [&_img]:pointer-events-none',
                dragging
                  ? 'transition-none'
                  : 'transition-[transform,opacity] motion-reduce:transition-none',
                exiting ? 'duration-[280ms] ease-in' : 'duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]',
                isTop ? 'cursor-grab touch-pan-y active:cursor-grabbing' : 'pointer-events-none',
              )}
            >
              {renderCard(item)}
              {isTop ? (
                <>
                  <span
                    aria-hidden="true"
                    style={{ opacity: likeShown }}
                    className="absolute top-6 left-6 -rotate-12 rounded-xl border-[3px] border-primary bg-background/85 px-3 py-1 font-heading text-xl font-bold tracking-wide text-primary uppercase backdrop-blur-sm"
                  >
                    {likeLabel}
                  </span>
                  <span
                    aria-hidden="true"
                    style={{ opacity: passShown }}
                    className="absolute top-6 right-6 rotate-12 rounded-xl border-[3px] border-foreground bg-background/85 px-3 py-1 font-heading text-xl font-bold tracking-wide text-foreground uppercase backdrop-blur-sm"
                  >
                    {passLabel}
                  </span>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex items-center justify-center gap-5">
        <button
          type="button"
          onClick={() => swipe('pass')}
          disabled={leaving !== null}
          aria-label={passLabel}
          className="flex size-14 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition duration-200 hover:scale-105 hover:text-foreground active:scale-95 disabled:opacity-60"
        >
          <X className="size-6" />
        </button>
        <button
          type="button"
          onClick={() => swipe('like')}
          disabled={leaving !== null}
          aria-label={likeLabel}
          className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/25 transition duration-200 hover:scale-105 active:scale-95 disabled:opacity-60"
        >
          <Heart className="size-7 fill-current" />
        </button>
      </div>
    </div>
  );
}

/** A card face for SwipeDeck: the photo fills the card, the name and one line sit on a soft shade at its foot, a few
 * tags under them. */
export function DeckPhoto({
  src,
  alt,
  title,
  subtitle,
  tags,
}: {
  src?: string;
  alt: string;
  title: ReactNode;
  subtitle?: ReactNode;
  tags?: string[];
}) {
  return (
    <div className="relative h-full w-full bg-muted">
      {src ? <img src={src} alt={alt} draggable={false} className="h-full w-full object-cover" /> : null}
      <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 via-black/40 to-transparent px-5 pt-24 pb-5 text-white">
        <p className="font-heading text-2xl leading-tight font-semibold">{title}</p>
        {subtitle ? <p className="mt-1 text-sm text-white/85">{subtitle}</p> : null}
        {tags && tags.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {tags.slice(0, 4).map((tag) => (
              <li key={tag} className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-medium backdrop-blur-sm">
                {tag}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
`;

const INBOX = `import type { ReactNode } from 'react';
import { Link } from '@orngpages/site-kit';
import { cn } from '../../lib/utils';
import LoadingList from './LoadingList';

export interface InboxEntry {
  id: string;
  /** The conversation's page (/messages/:id), whose screen is a ChatThread. */
  to: string;
  name: string;
  photo?: string;
  /** The last message, one line. */
  preview?: ReactNode;
  /** When it was sent, short ("10:42", "Mon"). */
  time?: ReactNode;
  unread?: boolean;
}

export interface InboxPerson {
  id: string;
  to: string;
  name: string;
  photo?: string;
}

function Face({ name, photo, className }: { name: string; photo?: string; className: string }) {
  return photo ? (
    <img src={photo} alt="" className={cn('shrink-0 rounded-full object-cover', className)} />
  ) : (
    <span
      aria-hidden="true"
      className={cn('flex shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-primary', className)}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * The conversations, newest first, the way messaging apps list them: a photo, the name, the last message and when,
 * unread ones in bold with a dot. people (new matches, friends to message) sit above as a row of round photos. Each
 * row opens its conversation, a page whose screen is a ChatThread.
 */
export default function Inbox({
  entries,
  people,
  peopleLabel = 'New',
  loading = false,
  empty,
}: {
  entries: InboxEntry[];
  people?: InboxPerson[];
  peopleLabel?: string;
  /** True only before the first records arrive. */
  loading?: boolean;
  /** Shown when there are no conversations yet. */
  empty?: ReactNode;
}) {
  return (
    <div className="space-y-6">
      {people && people.length > 0 ? (
        <section aria-label={peopleLabel} className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground">{peopleLabel}</h2>
          <ul className="-mx-4 flex gap-4 overflow-x-auto px-4 pt-1 pb-1 [scrollbar-width:none] md:mx-0 md:px-0">
            {people.map((person) => (
              <li key={person.id} className="shrink-0">
                <Link to={person.to} className="group flex w-16 flex-col items-center gap-1.5 text-foreground no-underline">
                  <span className="rounded-full p-0.5 ring-2 ring-primary transition-transform duration-200 group-hover:scale-105">
                    <Face name={person.name} photo={person.photo} className="size-14 text-lg" />
                  </span>
                  <span className="w-full truncate text-center text-xs font-medium">{person.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {loading && entries.length === 0 ? (
        <LoadingList rows={5} />
      ) : entries.length === 0 ? (
        (empty ?? null)
      ) : (
        <ul className="-mx-2">
          {entries.map((entry) => (
            <li key={entry.id}>
              <Link
                to={entry.to}
                className="flex items-center gap-3 rounded-xl px-2 py-2.5 text-foreground no-underline transition-colors duration-150 hover:bg-muted"
              >
                <Face name={entry.name} photo={entry.photo} className="size-12 text-base" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className={cn('truncate', entry.unread ? 'font-semibold' : 'font-medium')}>{entry.name}</span>
                    {entry.time ? (
                      <span className={cn('shrink-0 text-xs', entry.unread ? 'font-medium text-primary' : 'text-muted-foreground')}>
                        {entry.time}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span className={cn('truncate text-sm', entry.unread ? 'text-foreground' : 'text-muted-foreground')}>
                      {entry.preview}
                    </span>
                    {entry.unread ? (
                      <>
                        <span aria-hidden="true" className="ml-auto size-2.5 shrink-0 rounded-full bg-primary" />
                        <span className="sr-only">Unread</span>
                      </>
                    ) : null}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
`;

const DATA_TABLE = `import { useMemo, useState, type ReactNode } from 'react';
import { Link } from '@orngpages/site-kit';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface Column<T> {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  /** What the column sorts by; without it the column doesn't sort. */
  sortValue?: (row: T) => string | number | null | undefined;
  align?: 'left' | 'right';
  /** Hidden on phones: the less important columns. */
  wide?: boolean;
}

/**
 * Records as rows and columns, for tools and dashboards: a header that sorts (again to reverse), compact rows that
 * light up on hover, numbers right-aligned in even figures. With rowTo the first cell links to the record's screen and
 * the whole row opens it (a button in a later cell needs "relative z-10" to stay clickable). On phones the wide
 * columns hide, and the table scrolls sideways if it still must.
 */
export default function DataTable<T>({
  rows,
  columns,
  getKey,
  rowTo,
  loading = false,
  empty,
  caption,
}: {
  rows: T[];
  columns: Column<NoInfer<T>>[];
  getKey: (row: NoInfer<T>) => string;
  rowTo?: (row: NoInfer<T>) => string;
  /** True only before the first records arrive. */
  loading?: boolean;
  /** Shown when there are no rows: an EmptyState with the action that adds the first. */
  empty?: ReactNode;
  /** What the table lists, for screen readers. */
  caption?: string;
}) {
  const [sort, setSort] = useState<{ key: string; down: boolean } | null>(null);
  const sorted = useMemo(() => {
    const value = columns.find((column) => column.key === sort?.key)?.sortValue;
    if (!sort || !value) return rows;
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x == null || x === '') return 1;
      if (y == null || y === '') return -1;
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.down ? -order : order;
    });
  }, [rows, columns, sort]);

  if (loading && rows.length === 0) {
    return (
      <div aria-busy="true" aria-label="Loading" className="overflow-hidden rounded-lg border border-border">
        <div className="h-10 border-b border-border bg-muted/60" />
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex h-11 items-center gap-6 border-b border-border px-4 last:border-0">
            <span className="h-3 w-1/4 animate-pulse rounded bg-muted" />
            <span className="h-3 w-1/6 animate-pulse rounded bg-muted" />
            <span className="ml-auto h-3 w-12 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    );
  }
  if (rows.length === 0) {
    return <>{empty ?? null}</>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-background">
      <table className="w-full border-collapse text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="bg-muted/60">
          <tr className="border-b border-border">
            {columns.map((column) => {
              const active = sort?.key === column.key;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={active ? (sort?.down ? 'descending' : 'ascending') : undefined}
                  className={cn(
                    'h-10 px-3 text-xs font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4',
                    column.align === 'right' ? 'text-right' : 'text-left',
                    column.wide && 'hidden md:table-cell',
                  )}
                >
                  {column.sortValue ? (
                    <button
                      type="button"
                      onClick={() => setSort({ key: column.key, down: active ? !sort?.down : false })}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground',
                        active && 'text-foreground',
                        column.align === 'right' && 'flex-row-reverse',
                      )}
                    >
                      {column.label}
                      {active ? (
                        sort?.down ? (
                          <ArrowDown className="size-3.5" />
                        ) : (
                          <ArrowUp className="size-3.5" />
                        )
                      ) : (
                        <ChevronsUpDown className="size-3.5 opacity-50" />
                      )}
                    </button>
                  ) : (
                    column.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={getKey(row)} className="relative border-b border-border transition-colors duration-150 last:border-0 hover:bg-muted/50">
              {columns.map((column, index) => (
                <td
                  key={column.key}
                  className={cn(
                    'h-11 px-3 whitespace-nowrap first:pl-4 last:pr-4',
                    column.align === 'right' && 'text-right tabular-nums',
                    column.wide && 'hidden md:table-cell',
                    index === 0 && 'font-medium',
                  )}
                >
                  {index === 0 && rowTo ? (
                    <Link to={rowTo(row)} className="text-foreground no-underline after:absolute after:inset-0 hover:underline">
                      {column.render(row)}
                    </Link>
                  ) : (
                    column.render(row)
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
`;

const STAT_TILES = `import type { ReactNode } from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface Stat {
  label: ReactNode;
  value: ReactNode;
  /** A change under the value ("12% this week"); up counts as good unless good says otherwise. */
  change?: { text: ReactNode; up: boolean; good?: boolean };
}

const COLUMNS = ['grid-cols-1', 'grid-cols-2', 'grid-cols-2 lg:grid-cols-3', 'grid-cols-2 lg:grid-cols-4'];

/**
 * Two to four numbers that matter today (open jobs, due this week, revenue this month), above the list they come
 * from. Work them out from the records on the screen; never make them up.
 */
export default function StatTiles({ stats, loading = false }: { stats: Stat[]; loading?: boolean }) {
  return (
    <dl className={cn('grid gap-3', COLUMNS[Math.min(Math.max(stats.length, 1), 4) - 1])}>
      {stats.slice(0, 4).map((stat, index) => {
        const good = stat.change ? (stat.change.good ?? stat.change.up) : false;
        return (
          <div key={index} className="rounded-lg border border-border bg-background px-4 py-3.5">
            <dt className="text-xs font-medium text-muted-foreground">{stat.label}</dt>
            <dd className="mt-1.5 font-heading text-2xl font-semibold tracking-tight tabular-nums">
              {loading ? <span className="block h-7 w-16 animate-pulse rounded bg-muted" /> : stat.value}
            </dd>
            {stat.change && !loading ? (
              <dd className={cn('mt-1 flex items-center gap-1 text-xs font-medium', good ? 'text-emerald-600' : 'text-destructive')}>
                {stat.change.up ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                {stat.change.text}
              </dd>
            ) : null}
          </div>
        );
      })}
    </dl>
  );
}
`;

/** EN20: the app screen blocks, in the order the build note names them. */
export const APP_SCREEN_BLOCKS: readonly AppScreenBlock[] = [
  {
    id: 'search-list',
    name: 'SearchList',
    description:
      'a list with a search field and filter chips, rows (ListItem) or a grid of cards (PhotoCard)',
    source: SEARCH_LIST,
  },
  {
    id: 'detail-view',
    name: 'DetailView',
    description:
      "one record's screen: back link, photo, title, key facts, body, actions pinned in reach on phones",
    source: DETAIL_VIEW,
  },
  {
    id: 'profile-view',
    name: 'ProfileView',
    description:
      'a person: photo or initials, name, actions, numbers, about, interest chips, details',
    source: PROFILE_VIEW,
  },
  {
    id: 'swipe-deck',
    name: 'SwipeDeck',
    description:
      'cards swiped right to like and left to pass, with buttons and arrow keys too; DeckPhoto is a card face',
    source: SWIPE_DECK,
  },
  {
    id: 'inbox',
    name: 'Inbox',
    description:
      'the conversations with the last message, time and unread dot, new people as round photos above; each opens a ChatThread page',
    source: INBOX,
  },
  {
    id: 'data-table',
    name: 'DataTable',
    description: 'records as sortable rows and columns, each row opening its record',
    source: DATA_TABLE,
  },
  {
    id: 'stat-tiles',
    name: 'StatTiles',
    description: 'two to four numbers worked out from the records, above the list',
    source: STAT_TILES,
  },
];

/** Where each block goes in a project. */
export const APP_SCREEN_FILES: Readonly<Record<string, string>> = Object.fromEntries(
  APP_SCREEN_BLOCKS.map((block) => [`src/components/app/${block.name}.tsx`, block.source]),
);

/** What the build is told the screen blocks are, after the frame's components. */
export const APP_SCREENS_NOTE = `Screen pieces that take records as props (pass what useRecords gives): ${APP_SCREEN_BLOCKS.map((block) => `${block.name} (${block.description})`).join('; ')}.`;
