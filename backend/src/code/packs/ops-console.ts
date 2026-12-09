import { APP_COMPONENT_FILES } from './app-shared';
import type { DesignPack } from './types';

/**
 * BUILDER-ENHANCEMENTS EN20: a dense work tool for a business's own team (dispatch, tickets, rosters, a client
 * pipeline). Its own frame: a sidebar on bigger screens with the current screen named in a slim top bar, and the usual
 * tab bar on phones. Same API as the shared AppShell, so every app component and screen block works in it.
 */
const SIDEBAR_SHELL = `import { createContext, useState, type ReactNode } from 'react';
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

/** Lets a screen that scrolls inside itself (ChatThread) turn on fill without the page passing it. */
export const ShellFillContext = createContext<((fill: boolean) => void) | null>(null);

/**
 * The app's frame for a work tool: a sidebar (the name, the sections with icons, the account) on bigger screens, a
 * slim top bar naming the current screen with its actions, and a tab bar on phones. Pass nav with lucide icons
 * ({ to: '/jobs', label: 'Jobs', icon: Briefcase }); without it the menu pages are used. fill makes the content
 * exactly fill the screen, for a screen that scrolls inside itself; a ChatThread turns it on by itself. While a
 * SignInCard shows, the sidebar and the tab bar step aside: there's nowhere to go before signing in.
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
  // A SignInCard on screen: no sidebar or tabs until the visitor is in.
  const tabs = !useSignInShowing();
  const items: NavItem[] = nav ?? pages.map((page) => ({ to: page.path, label: page.label }));
  const isCurrent = (to: string) => pages.some((page) => page.path === to && page.current);
  const current = items.find((item) => isCurrent(item.to));
  return (
    <div
      className={cn(
        // overflow-x-clip: a card swiped off the screen never lets the page pan sideways.
        'overflow-x-clip bg-background text-foreground',
        filled ? 'flex h-dvh flex-col' : 'min-h-screen',
        tabs && 'md:pl-60',
        tabs && (filled ? 'pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0' : 'pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0'),
      )}
    >
      <aside data-section-id="app-sidebar" className={cn('fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-border bg-muted/60', tabs && 'md:flex')}>
        <div className="flex h-14 shrink-0 items-center gap-2.5 px-5">
          <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
            {name.charAt(0)}
          </span>
          <Link to="/" className="truncate font-heading text-[15px] font-semibold tracking-tight text-foreground no-underline">
            {name}
          </Link>
        </div>
        <nav aria-label="App" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">
          {items.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              aria-current={isCurrent(item.to) ? 'page' : undefined}
              className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground no-underline transition-colors duration-150 hover:bg-background hover:text-foreground aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-xs"
            >
              {item.icon ? <item.icon className="size-4 shrink-0" /> : null}
              {item.label}
            </Link>
          ))}
        </nav>
        {user ? (
          <div className="flex items-center gap-2 border-t border-border p-3">
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-primary uppercase">
              {user.email.charAt(0)}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{user.email}</span>
            <Button variant="ghost" size="icon" className="size-8" aria-label="Sign out" onClick={() => void signOut()}>
              <LogOut className="size-4" />
            </Button>
          </div>
        ) : null}
      </aside>
      <header data-section-id="app-header" className="sticky top-0 z-30 shrink-0 border-b border-border bg-background/90 backdrop-blur">
        <div className="flex h-14 items-center gap-3 px-4 md:px-8">
          <Link to="/" className={cn('min-w-0 truncate font-heading text-base font-semibold tracking-tight text-foreground no-underline', tabs && 'md:hidden')}>
            {name}
          </Link>
          {current && tabs ? <span className="hidden text-sm font-medium text-muted-foreground md:block">{current.label}</span> : null}
          <div className="ml-auto flex items-center gap-2">
            {actions}
            {user ? (
              <Button variant="ghost" size="icon" className="md:hidden" aria-label="Sign out" onClick={() => void signOut()}>
                <LogOut />
              </Button>
            ) : null}
          </div>
        </div>
      </header>
      <main
        id="main"
        className={
          filled
            ? 'flex min-h-0 w-full flex-1 flex-col px-4 md:px-8'
            : 'mx-auto w-full max-w-7xl px-4 py-5 md:px-8 md:py-8'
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
              className="flex h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium text-muted-foreground no-underline transition-colors duration-200 aria-[current=page]:text-primary"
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

export const OPS_CONSOLE: DesignPack = {
  id: 'ops-console',
  name: 'Ops console',
  kind: 'app',
  direction: 'ops console',
  description:
    "A dense work tool for a business's own team: a white base with cool grey surfaces, IBM Plex Sans throughout, one indigo accent for the main action and the current row, a teal accent for done states, small corners and compact rows. Its AppShell is a sidebar on bigger screens. It opens straight on the work at / (StatTiles over a DataTable or SearchList of the jobs, tickets or shifts, each row opening a DetailView), never a welcome page; no photos unless the records have them.",
  fits: [
    'crm',
    'pipeline',
    'dispatch*',
    'fleet',
    'ticket*',
    'helpdesk',
    'support',
    'queue',
    'operation*',
    'ops',
    'workflow',
    'kanban',
    'roster',
    'shift',
    'staff',
    'employee*',
    'payroll',
    'attendance',
    'timesheet*',
    'technician*',
    'work order',
    'maintenance',
    'internal',
    'back office',
  ],
  theme: {
    preset: 'ops-console',
    colors: {
      primary: '#4338ca',
      primaryForeground: '#ffffff',
      secondary: '#0b1220',
      accent: '#0d9488',
      background: '#ffffff',
      surface: '#f3f5f8',
      foreground: '#0b1220',
      muted: '#566074',
      border: '#e3e7ee',
    },
    fonts: { heading: 'ibm-plex-sans', body: 'ibm-plex-sans' },
    radius: 'sm',
    buttonStyle: 'solid',
    density: 'compact',
  },
  photoQueries: [],
  files: { ...APP_COMPONENT_FILES, 'src/components/app/AppShell.tsx': SIDEBAR_SHELL },
};
