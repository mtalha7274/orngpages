import { APP_SCREEN_FILES, APP_SCREENS_NOTE } from '../blocks/app-screens';

/**
 * BUILDER-QUALITY-PLAN BQ4.3: the app component set every app pack brings, in `src/components/app`. App screens are
 * the app's own, so a pack doesn't write them: it gives the build a calm, consistent frame and parts to compose
 * screens from (the theme makes them each pack's look). They use `useAuth`, so they belong on app pages
 * (`render: "app"`). BQ4.8 added ChatThread (the message field pinned to the bottom of a screen-filling shell),
 * PhotoCard (photo-led apps), HighlightCard (one key fact in the brand colour) and a SignInCard that centres
 * itself.
 */

const APP_SHELL = `import { createContext, useState, type ReactNode } from 'react';
import { Link, useAuth, usePages, useSignInShowing, useSite } from '@orngpages/site-kit';
import { LogOut, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';

const TAB_COLUMNS = ['grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4', 'grid-cols-5'];

export interface NavItem {
  to: string;
  label: string;
  icon?: LucideIcon;
}

/** Lets a screen that scrolls inside itself (ChatThread) turn on \`fill\` without the page passing it. */
export const ShellFillContext = createContext<((fill: boolean) => void) | null>(null);

/**
 * The app's frame: a top bar (name, sections, account) and, on phones, a tab bar at the bottom. Pass \`nav\` with
 * icons for the tab bar (\`{ to: '/discover', label: 'Discover', icon: Compass }\`); without it the menu pages are used.
 * \`fill\` makes the content exactly fill the screen between the bars (no page scroll), for a screen that scrolls
 * inside itself; a ChatThread turns it on by itself. While a SignInCard shows, the sections and the tab bar step
 * aside: there's nowhere to go before signing in.
 */
export default function AppShell({
  children,
  nav,
  actions,
  fill = false,
}: {
  children: ReactNode;
  nav?: NavItem[];
  actions?: ReactNode;
  fill?: boolean;
}) {
  const { name } = useSite();
  const { user, signOut } = useAuth();
  const pages = usePages();
  const [filledByChild, setFilledByChild] = useState(false);
  const filled = fill || filledByChild;
  // A SignInCard on screen: no tabs until the visitor is in.
  const tabs = !useSignInShowing();
  const items: NavItem[] = nav ?? pages.map((page) => ({ to: page.path, label: page.label }));
  const isCurrent = (to: string) => pages.some((page) => page.path === to && page.current);
  return (
    <div
      className={cn(
        // overflow-x-clip: a card swiped off the screen never lets the page pan sideways.
        'overflow-x-clip bg-background text-foreground',
        filled ? 'flex h-dvh flex-col' : 'min-h-screen',
        tabs && (filled ? 'pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0' : 'pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0'),
      )}
    >
      <header data-section-id="app-header" className="sticky top-0 z-40 shrink-0 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 md:px-6">
          <Link to="/" className="min-w-0 truncate font-heading text-base font-semibold tracking-tight text-foreground no-underline">
            {name}
          </Link>
          <nav aria-label="App" className={cn('hidden items-center gap-1', tabs && 'md:flex')}>
            {items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                aria-current={isCurrent(item.to) ? 'page' : undefined}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {actions}
            {user ? (
              <>
                <span className="hidden max-w-48 truncate text-sm text-muted-foreground sm:block">{user.email}</span>
                <Button variant="ghost" size="icon" aria-label="Sign out" onClick={() => void signOut()}>
                  <LogOut />
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </header>
      <main
        id="main"
        className={
          filled
            ? 'mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col px-4 md:px-6'
            : 'mx-auto max-w-6xl px-4 py-6 md:px-6 md:py-10'
        }
      >
        <ShellFillContext value={setFilledByChild}>{children}</ShellFillContext>
      </main>
      {tabs ? (
        <nav
          aria-label="App tabs"
          className={cn(
            'fixed inset-x-0 bottom-0 z-40 grid border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden',
            TAB_COLUMNS[Math.min(items.length, 5) - 1],
          )}
        >
          {items.slice(0, 5).map((item) => (
            <Link
              key={item.to}
              to={item.to}
              aria-current={isCurrent(item.to) ? 'page' : undefined}
              className={cn(
                'flex h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium text-muted-foreground no-underline transition-colors duration-200',
                'aria-[current=page]:text-primary',
              )}
            >
              {item.icon ? (
                <item.icon className="size-5" />
              ) : (
                <span className="flex size-5 items-center justify-center rounded-full bg-muted text-[10px] font-bold">
                  {item.label.slice(0, 1)}
                </span>
              )}
              <span className="max-w-full truncate">{item.label}</span>
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
`;

const PAGE_HEADER = `import type { ReactNode } from 'react';

/** The top of a screen: its title, one line about it, and its main actions on the right. */
export default function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between md:mb-8">
      <div className="space-y-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-3xl">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground md:text-base">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
`;

const EMPTY_STATE = `import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** What a list shows when it has nothing yet: what will appear here, and the one thing to do next. */
export default function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border px-6 py-14 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-6" />
      </span>
      <h2 className="font-heading text-lg font-semibold">{title}</h2>
      {description ? <p className="max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
`;

const LIST_ITEM = `import type { ReactNode } from 'react';
import { Link } from '@orngpages/site-kit';
import { ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils';

/** One row of a list: a picture or icon, a title and a line under it, something on the right. With \`to\` the whole
 * row opens that page. Put rows in a \`<ul className="divide-y divide-border rounded-xl border border-border bg-background">\`. */
export default function ListItem({
  title,
  subtitle,
  media,
  meta,
  to,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  media?: ReactNode;
  meta?: ReactNode;
  to?: string;
}) {
  const body = (
    <>
      {media ? <span className="shrink-0">{media}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {subtitle ? <span className="block truncate text-sm text-muted-foreground">{subtitle}</span> : null}
      </span>
      {meta ? <span className="shrink-0 text-sm text-muted-foreground">{meta}</span> : null}
      {to ? <ChevronRight className="size-4 shrink-0 text-muted-foreground" /> : null}
    </>
  );
  const row = 'flex items-center gap-3 px-4 py-3';
  return (
    <li>
      {to ? (
        <Link to={to} className={cn(row, 'text-foreground no-underline transition-colors hover:bg-muted/60')}>
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}
`;

const LOADING_LIST = `/** While a list loads: a few grey rows in its shape, never a "Loading…" line on a blank screen. */
export default function LoadingList({ rows = 4 }: { rows?: number }) {
  return (
    <ul aria-busy="true" aria-label="Loading" className="divide-y divide-border rounded-xl border border-border bg-background">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex items-center gap-3 px-4 py-3">
          <span className="size-10 animate-pulse rounded-full bg-muted" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-1/3 animate-pulse rounded bg-muted" />
            <span className="block h-3 w-1/2 animate-pulse rounded bg-muted" />
          </span>
        </li>
      ))}
    </ul>
  );
}
`;

const SIGN_IN_CARD = `import { useContext, useState } from 'react';
import { useAuth, useSignInScreen, useSite } from '@orngpages/site-kit';
import { Mail, MailCheck } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { ShellFillContext } from './AppShell';

/**
 * Sign in with an email link (or at once in a preview that signs in directly). Shown when \`useAuth().user\` is null.
 * It centres itself in the space it's given, inside an AppShell or on its own; don't wrap it in another card. While
 * it shows, the AppShell hides its sections and tab bar.
 */
export default function SignInCard({ title, description }: { title?: string; description?: string }) {
  const { name } = useSite();
  const { signIn } = useAuth();
  // Inside an AppShell the top bar takes part of the screen; on its own it centres in the whole screen.
  const inShell = useContext(ShellFillContext) !== null;
  // The AppShell hides its tabs while this shows.
  useSignInScreen();
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const submit = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setState('sending');
    try {
      const result = await signIn(email);
      setState(result.signedIn ? 'idle' : 'sent');
    } catch {
      setState('error');
    }
  };
  const sent = state === 'sent';
  return (
    <div
      className={
        'flex w-full items-center justify-center px-4 py-10 ' +
        (inShell ? 'min-h-[calc(100svh-8rem)]' : 'min-h-[calc(100svh-4rem)]')
      }
    >
      <div className="w-full max-w-sm rounded-2xl border border-border bg-background p-7 text-center shadow-[0_1px_2px_rgb(0_0_0/0.04),0_16px_40px_-12px_rgb(0_0_0/0.14)] sm:p-8">
        <span className="mx-auto mb-5 flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          {sent ? <MailCheck className="size-6" /> : <Mail className="size-6" />}
        </span>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          {sent ? 'Check your email' : (title ?? 'Sign in to ' + name)}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {sent
            ? 'We sent a sign-in link to ' + email + '.'
            : (description ?? 'Enter your email to sign in or create an account.')}
        </p>
        {sent ? (
          <Button variant="ghost" className="mt-6 w-full" onClick={() => setState('idle')}>
            Use another email
          </Button>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-4 text-left">
            <div className="space-y-2">
              <Label htmlFor="sign-in-email">Email</Label>
              <Input
                id="sign-in-email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
                className="h-12"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            {state === 'error' ? (
              <p role="alert" className="text-sm text-destructive">
                That did not work. Check the address and try again.
              </p>
            ) : null}
            <Button type="submit" size="lg" className="w-full" disabled={state === 'sending'}>
              {state === 'sending' ? 'Sending…' : 'Continue with email'}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
`;

const CHAT_THREAD = `import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { SendHorizontal } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { ShellFillContext } from './AppShell';

export interface ChatMessage {
  id: string;
  body: ReactNode;
  /** Sent by the signed-in visitor: shown on the right in the accent colour. */
  mine: boolean;
  /** A short time or status under the last bubble of a run ("10:42", "Seen"). */
  meta?: ReactNode;
}

/**
 * A conversation, the way messaging apps lay it out: the messages scroll, the newest at the bottom, and the message
 * field stays pinned to the bottom of the screen (above the phone tab bar). Inside an AppShell it makes the shell
 * fill the screen. \`onSend\` saves the text: the field clears at once and gets the text back if saving fails.
 */
export default function ChatThread({
  messages,
  onSend,
  loading = false,
  header,
  empty,
  placeholder = 'Write a message',
}: {
  messages: ChatMessage[];
  onSend: (text: string) => unknown;
  /** True only before the first messages arrive. */
  loading?: boolean;
  /** Who the conversation is with, above the messages (an avatar and a name). */
  header?: ReactNode;
  /** Shown when there are no messages yet. */
  empty?: ReactNode;
  placeholder?: string;
}) {
  const setFill = useContext(ShellFillContext);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  useLayoutEffect(() => {
    setFill?.(true);
    return () => setFill?.(false);
  }, [setFill]);
  useEffect(() => {
    const element = scroller.current;
    if (!element || messages.length === 0) return;
    element.scrollTo({ top: element.scrollHeight, behavior: shown.current ? 'smooth' : 'auto' });
    shown.current = true;
  }, [messages.length]);
  const send = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setDraft('');
    setSending(true);
    try {
      await onSend(text);
    } catch {
      setDraft(text);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
      {header ? <div className="shrink-0 border-b border-border py-3">{header}</div> : null}
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain py-4">
        {loading && messages.length === 0 ? (
          <div aria-busy="true" aria-label="Loading" className="mt-auto flex flex-col gap-2">
            <span className="h-10 w-2/5 animate-pulse rounded-2xl bg-muted" />
            <span className="h-10 w-1/2 self-end animate-pulse rounded-2xl bg-muted" />
            <span className="h-10 w-1/3 animate-pulse rounded-2xl bg-muted" />
          </div>
        ) : messages.length === 0 ? (
          <div className="m-auto max-w-xs text-center text-sm text-muted-foreground">{empty}</div>
        ) : (
          <ul aria-live="polite" className="mt-auto flex flex-col gap-1">
            {messages.map((message, index) => {
              const last = messages[index + 1]?.mine !== message.mine;
              return (
                <li
                  key={message.id}
                  className={cn('flex flex-col', message.mine ? 'items-end' : 'items-start', last && 'mb-3')}
                >
                  <p
                    className={cn(
                      'max-w-[80%] rounded-2xl px-4 py-2.5 text-[15px] leading-snug break-words whitespace-pre-wrap',
                      message.mine ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground',
                      last && (message.mine ? 'rounded-br-md' : 'rounded-bl-md'),
                    )}
                  >
                    {message.body}
                  </p>
                  {last && message.meta ? (
                    <span className="mt-1 px-1 text-xs text-muted-foreground">{message.meta}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <form onSubmit={send} className="flex shrink-0 items-center gap-2 border-t border-border bg-background py-3">
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={placeholder}
          aria-label="Message"
          maxLength={2000}
          className="h-11 flex-1 rounded-full px-4"
        />
        <Button
          type="submit"
          size="icon"
          className="rounded-full"
          disabled={sending || !draft.trim()}
          aria-label="Send"
        >
          <SendHorizontal />
        </Button>
      </form>
    </div>
  );
}
`;

const PHOTO_CARD = `import type { ReactNode } from 'react';
import { Link } from '@orngpages/site-kit';
import { cn } from '../../lib/utils';

const ASPECTS = { portrait: 'aspect-[3/4]', square: 'aspect-square', wide: 'aspect-video' } as const;

/**
 * A photo-led card for people, places, listings and events: the photo fills it, the title and one line sit on a soft
 * shade at its foot, a small badge at the top, actions under it. With \`to\` the photo opens that page. Lay cards out in
 * \`grid grid-cols-2 gap-3 md:grid-cols-3\` (or one large card for a deck).
 */
export default function PhotoCard({
  src,
  alt,
  title,
  subtitle,
  badge,
  actions,
  to,
  aspect = 'portrait',
}: {
  src: string;
  alt: string;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  to?: string;
  aspect?: keyof typeof ASPECTS;
}) {
  const media = (
    <>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className={cn('w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]', ASPECTS[aspect])}
      />
      <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 via-black/35 to-transparent px-4 pt-14 pb-4 text-left text-white">
        <span className="block font-heading text-lg leading-tight font-semibold">{title}</span>
        {subtitle ? <span className="mt-0.5 block text-sm text-white/80">{subtitle}</span> : null}
      </span>
      {badge ? (
        <span className="absolute top-3 left-3 rounded-full bg-background/90 px-2.5 py-1 text-xs font-medium text-foreground backdrop-blur">
          {badge}
        </span>
      ) : null}
    </>
  );
  return (
    <div className="group overflow-hidden rounded-2xl border border-border bg-card">
      {to ? (
        <Link to={to} className="relative block overflow-hidden no-underline">
          {media}
        </Link>
      ) : (
        <div className="relative overflow-hidden">{media}</div>
      )}
      {actions ? <div className="flex items-center justify-center gap-3 p-3">{actions}</div> : null}
    </div>
  );
}
`;

const HIGHLIGHT_CARD = `import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * The one thing that matters most on a screen, in the brand colour: the next booking, a points or stamp balance,
 * today's total. One per screen, at the top; everything else stays quiet.
 */
export default function HighlightCard({
  icon: Icon,
  eyebrow,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-primary p-6 text-primary-foreground shadow-sm">
      <span aria-hidden="true" className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-white/10" />
      <span aria-hidden="true" className="pointer-events-none absolute -right-6 -bottom-20 size-40 rounded-full bg-white/5" />
      <div className="relative flex items-start gap-4">
        {Icon ? (
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/15">
            <Icon className="size-5" />
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          {eyebrow ? <p className="text-xs font-medium tracking-widest uppercase opacity-80">{eyebrow}</p> : null}
          <p className="mt-1 font-heading text-2xl leading-tight font-semibold">{title}</p>
          {description ? <p className="mt-1 text-sm opacity-85">{description}</p> : null}
          {action ? <div className="mt-4">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}
`;

/** The files every app pack writes. */
export const APP_COMPONENT_FILES: Readonly<Record<string, string>> = {
  'src/components/app/AppShell.tsx': APP_SHELL,
  'src/components/app/PageHeader.tsx': PAGE_HEADER,
  'src/components/app/EmptyState.tsx': EMPTY_STATE,
  'src/components/app/ListItem.tsx': LIST_ITEM,
  'src/components/app/LoadingList.tsx': LOADING_LIST,
  'src/components/app/SignInCard.tsx': SIGN_IN_CARD,
  'src/components/app/ChatThread.tsx': CHAT_THREAD,
  'src/components/app/PhotoCard.tsx': PHOTO_CARD,
  'src/components/app/HighlightCard.tsx': HIGHLIGHT_CARD,
  // BUILDER-ENHANCEMENTS EN20: the screen blocks (a search list, a record, a profile, a swipe deck, the inbox, a table).
  ...APP_SCREEN_FILES,
};

/** The app components by name, for the planner (`AppShell`, `PageHeader`…). */
export const APP_COMPONENT_NAMES: readonly string[] = Object.keys(APP_COMPONENT_FILES).map((path) =>
  path.slice(path.lastIndexOf('/') + 1, -'.tsx'.length),
);

/** What the build is told the app components are. */
export const APP_COMPONENTS_NOTE =
  'App screens compose these (in src/components/app, on `render: "app"` pages): AppShell (the frame: top bar, account, a phone tab bar; pass `nav` items with lucide icons), PageHeader (title, description, actions), EmptyState (icon, title, description, action), ListItem (a row; with `to` it opens a page), PhotoCard (a photo-led card for people, places, listings and events), HighlightCard (the one key thing on a screen in the brand colour: the next booking, a points balance), LoadingList (skeleton rows while a list loads), ChatThread (a conversation: messages scroll, the message field stays pinned to the bottom; every chat or message screen uses it) and SignInCard (email sign-in, centred on its own; shown when there is no user).' +
  ` ${APP_SCREENS_NOTE} ` +
  'The home page (/) is the main working screen (the deck, the list, the board), never a landing page unless the owner asked for one. Show a skeleton only while `loading` is true: the hooks keep the records on screen while they re-read after a save.';

/** BUILDER-ENHANCEMENTS J10: where an app's home page lives. */
export const APP_HOME_PATH = 'src/pages/Home.tsx';

/**
 * J10: the home screen an app pack places when the project's Home is still the empty starter (`<></>`), so a saved app
 * never renders blank before its own screens are written. A calm, static screen (no data hooks: the starter Home isn't
 * an app page yet). The first build replaces it with the app's main working screen.
 * J4: once the app has sample records and this is still its Home, `seededStarterHome` shows them instead.
 */
export const APP_STARTER_HOME = `import { useSite } from '@orngpages/site-kit';
import { Sparkles } from 'lucide-react';

/** The app's first screen until its own screens are written. */
export default function Home() {
  const { name } = useSite();
  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-background px-6 py-16 text-foreground">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Sparkles aria-hidden className="size-6" />
        </span>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{name}</h1>
        <p className="text-muted-foreground">The first screens are on their way.</p>
      </div>
    </div>
  );
}
`;

/** J10: a home page with nothing on it (the converted starter of a project with no sections: \`<></>\`). */
export function isEmptyHome(source: string | undefined): boolean {
  if (source === undefined) {
    return true;
  }
  const body = /return\s*\(?\s*([\s\S]*?)\s*\)?\s*;?\s*\}\s*$/.exec(source)?.[1] ?? '';
  return /^<>\s*<\/>$/.test(body.trim()) || /^null$/.test(body.trim());
}

/** J4: what a seeded starter Home shows of a collection: its name field, a photo and one more line. */
export interface StarterHomeFields {
  collection: string;
  label: string;
  title: string | null;
  photo: { field: string; many: boolean } | null;
  detail: string | null;
}

const read = (field: string) => `record.${field}`;

/**
 * J4 with J10: the starter Home once the app has sample rows (its own screens weren't saved yet): the main collection's
 * records as calm cards, read with `useRecords`, so the preview shows the app's data instead of "on their way".
 */
export function seededStarterHome(fields: StarterHomeFields): string {
  const photo = fields.photo
    ? fields.photo.many
      ? `${read(fields.photo.field)}?.[0]`
      : read(fields.photo.field)
    : null;
  return `import { useRecords, useSite } from '@orngpages/site-kit';

/** The app's first screen until its own screens are written: its sample ${fields.label.toLowerCase()}. */
export default function Home() {
  const { name } = useSite();
  const { records, loading } = useRecords('${fields.collection}', { limit: 12 });
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 text-foreground">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">{name}</h1>
      <p className="mt-1 text-muted-foreground">${fields.label}</p>
      {loading ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((n) => (
            <div key={n} className="h-48 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : records.length === 0 ? (
        <p className="mt-6 text-muted-foreground">Nothing here yet.</p>
      ) : (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {records.map((record) => (
            <li key={record.id} className="overflow-hidden rounded-xl border border-border bg-card">
${
  photo
    ? `              {${photo} ? (
                <img src={String(${photo})} alt="" className="aspect-[4/3] w-full object-cover" loading="lazy" />
              ) : null}
`
    : ''
}              <div className="p-4">
                <p className="font-medium">{String(${fields.title ? `${read(fields.title)} ?? ''` : `'${fields.label}'`})}</p>
${
  fields.detail
    ? `                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{String(${read(fields.detail)} ?? '')}</p>
`
    : ''
}              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
`;
}
