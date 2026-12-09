import { APP_COMPONENT_FILES } from './app-shared';
import type { DesignPack } from './types';

/**
 * BUILDER-ENHANCEMENTS EN20: a warm, cheerful consumer look for apps people open every day for fun or to learn
 * (flashcards, quizzes, a pet's diary, a kids' chore chart). Its own frame: a light top bar with the sections as pills,
 * and on phones a floating rounded dock instead of the edge-to-edge tab bar. Same API as the shared AppShell, so
 * every app component and screen block works in it.
 */
const DOCK_SHELL = `import { createContext, useState, type ReactNode } from 'react';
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
 * The app's frame, phone first: a light top bar (the name, the sections as pills on bigger screens, the account) and,
 * on phones, a floating rounded dock with the sections. Pass nav with lucide icons for the dock
 * ({ to: '/learn', label: 'Learn', icon: BookOpen }); without it the menu pages are used. fill makes the content
 * exactly fill the screen above the dock, for a screen that scrolls inside itself; a ChatThread turns it on by itself.
 * While a SignInCard shows, the pills and the dock step aside: there's nowhere to go before signing in.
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
  // A SignInCard on screen: no dock until the visitor is in.
  const tabs = !useSignInShowing();
  const items: NavItem[] = nav ?? pages.map((page) => ({ to: page.path, label: page.label }));
  const isCurrent = (to: string) => pages.some((page) => page.path === to && page.current);
  return (
    <div
      className={cn(
        // overflow-x-clip: a card swiped off the screen never lets the page pan sideways.
        'overflow-x-clip bg-background text-foreground',
        filled ? 'flex h-dvh flex-col' : 'min-h-screen',
        tabs && (filled ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-0' : 'pb-[calc(7rem+env(safe-area-inset-bottom))] md:pb-0'),
      )}
    >
      <header data-section-id="app-header" className="sticky top-0 z-40 shrink-0 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-4 px-4 md:px-6">
          <Link to="/" className="flex min-w-0 items-center gap-2.5 font-heading text-lg font-semibold tracking-tight text-foreground no-underline">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-base text-primary-foreground shadow-sm">
              {name.charAt(0)}
            </span>
            <span className="truncate">{name}</span>
          </Link>
          <nav aria-label="App" className={cn('ml-auto hidden items-center gap-1 rounded-full bg-muted p-1', tabs && 'md:flex')}>
            {items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                aria-current={isCurrent(item.to) ? 'page' : undefined}
                className="rounded-full px-4 py-1.5 text-sm font-semibold text-muted-foreground no-underline transition-all duration-200 hover:text-foreground aria-[current=page]:bg-background aria-[current=page]:text-foreground aria-[current=page]:shadow-sm"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            {actions}
            {user ? (
              <Button variant="ghost" size="icon" className="rounded-full" aria-label="Sign out" onClick={() => void signOut()}>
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
            ? 'mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-4 md:px-6'
            : 'mx-auto max-w-3xl px-4 pt-2 pb-8 md:px-6 md:pt-6'
        }
      >
        <ShellFillContext value={setFilledByChild}>{children}</ShellFillContext>
      </main>
      {tabs ? (
        <nav aria-label="App tabs" className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-md md:hidden">
          <div
            className={cn(
              'grid gap-1 rounded-full border border-border bg-background/95 p-1.5 shadow-[0_10px_30px_-10px_rgb(0_0_0/0.3)] backdrop-blur',
              TAB_COLUMNS[Math.min(items.length, 5) - 1],
            )}
          >
            {items.slice(0, 5).map((item) => (
              <Link
                key={item.to}
                to={item.to}
                aria-current={isCurrent(item.to) ? 'page' : undefined}
                className="flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-semibold text-muted-foreground no-underline transition-colors duration-200 aria-[current=page]:bg-accent aria-[current=page]:text-primary"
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
          </div>
        </nav>
      ) : null}
    </div>
  );
}
`;

export const SUNNY_POP: DesignPack = {
  id: 'sunny-pop',
  name: 'Sunny pop',
  kind: 'app',
  direction: 'sunny pop',
  description:
    "A cheerful consumer app for everyday fun and learning: a warm cream base with sunny surfaces, Fredoka headings with Nunito body, one rich violet for the main action and progress, an amber accent for streaks and rewards, big rounded corners and pill buttons. Its AppShell has a floating rounded dock on phones and pill tabs above. It opens straight on what people do at / (today's cards or quiz, the pet's day, the chores), one big friendly action per screen; a streak or score goes in one HighlightCard, never a page of stats.",
  fits: [
    'learn*',
    'quiz*',
    'flashcard',
    'vocab*',
    'spelling',
    'lesson',
    'language',
    'trivia',
    'puzzle',
    'kid',
    'kids',
    'children',
    'student',
    'homework',
    'tutor*',
    'chore',
    'streak',
    'pet',
    'puppy',
    'dog',
    'cat',
  ],
  theme: {
    preset: 'sunny-pop',
    colors: {
      primary: '#6d28d9',
      primaryForeground: '#ffffff',
      secondary: '#241b3a',
      accent: '#f59e0b',
      background: '#fffcf5',
      surface: '#fff3d9',
      foreground: '#211a33',
      muted: '#5d566c',
      border: '#f0e3c6',
    },
    fonts: { heading: 'fredoka', body: 'nunito' },
    radius: 'lg',
    buttonStyle: 'pill',
    density: 'comfortable',
  },
  photoQueries: [],
  files: { ...APP_COMPONENT_FILES, 'src/components/app/AppShell.tsx': DOCK_SHELL },
};
