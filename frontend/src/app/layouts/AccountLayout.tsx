import { ArrowLeft, CircleUser, LogOut } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useCurrentUser, useLogout } from '@/features/auth/hooks';
import { MarketingBrand } from '@/components/marketing/MarketingBrand';
import { MarketingShell } from '@/components/marketing/MarketingShell';
import { lastProjectId } from '@/features/projects/last-project';
import { edition } from '@/edition/registry';
import { useSingleOwner } from '@/features/platform/api';

const NotificationsBell = lazy(() =>
  import('@/features/notifications/NotificationsBell').then((m) => ({
    default: m.NotificationsBell,
  })),
);

/** Billing, account and log out. */
function AccountMenu() {
  const user = useCurrentUser();
  const logout = useLogout();
  // OS1.2, OS1.3.7: Billing is the hosted product's.
  const billing = edition().billing;
  // OS2.2.2: a self-hosted owner's keys.
  const singleOwner = useSingleOwner();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label="Your account">
          <CircleUser aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        {user && (
          <>
            <DropdownMenuLabel className="max-w-64 truncate text-xs font-normal text-muted-foreground">
              {user.email}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        {billing && (
          <DropdownMenuItem asChild>
            <Link to="/billing">Billing</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <Link to="/account">Account</Link>
        </DropdownMenuItem>
        {singleOwner && (
          <DropdownMenuItem asChild>
            <Link to="/keys">Keys</Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
          <LogOut aria-hidden /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Billing and Account stand on their own, outside the editor, in the public pages' light look. The way back leads to
 * the project the owner last worked on. (OrngBot has its own accounts and Account page since ORNGBOT-AUTH-PLAN.)
 */
export function AccountLayout() {
  const { pathname } = useLocation();
  const backTo = lastProjectId();
  const back = {
    href: backTo ? `/projects/${backTo}` : '/projects',
    label: backTo ? 'Back to builder' : 'Your projects',
  };

  return (
    <MarketingShell>
      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/80 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-8">
          <MarketingBrand />
          <div className="flex items-center gap-1">
            <Suspense fallback={<div className="size-8" />}>
              <NotificationsBell />
            </Suspense>
            <Link
              to={back.href}
              className={buttonVariants({
                variant: 'ghost',
                size: 'sm',
                className: 'group/back',
              })}
            >
              <ArrowLeft aria-hidden className="group-hover/back:-translate-x-0.5" />
              <span className="sr-only sm:not-sr-only">{back.label}</span>
            </Link>
            <AccountMenu />
          </div>
        </div>
      </header>
      <main
        key={pathname}
        className="mx-auto w-full max-w-6xl flex-1 animate-page px-4 py-12 sm:px-8 sm:py-16"
      >
        <Outlet />
      </main>
    </MarketingShell>
  );
}
