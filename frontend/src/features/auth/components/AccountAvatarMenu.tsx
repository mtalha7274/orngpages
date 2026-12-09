import type { SessionUser } from '@repo/shared';
import { ChevronsUpDown, CreditCard, KeyRound, LogOut, UserRound } from 'lucide-react';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ThemeMenu } from '@/components/common/ThemeMenu';
import { DESKTOP_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';
import { edition, usePlanLabel } from '@/edition/registry';
import { useSingleOwner } from '@/features/platform/api';
import { useCurrentUser, useLogout } from '../hooks';

/** The first letter of the owner's name, else of their email. */
export function userInitial(user: SessionUser | null): string {
  return (user?.name?.trim() || user?.email || '?').charAt(0);
}

/** What the owner is called in the app: their first name, else the part of their email before the @. */
export function firstName(user: SessionUser | null): string {
  return user?.name?.trim().split(/\s+/)[0] || user?.email.split('@')[0] || '';
}

const AVATAR =
  'relative flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/[0.1] text-[11px] font-semibold text-foreground uppercase ring-1 ring-foreground/[0.08]';

/** A small round avatar with the owner's initial, as a button (a menu trigger passes its props and ref through). */
export function AvatarButton({
  user,
  className,
  children,
  ...props
}: ComponentProps<'button'> & { user: SessionUser | null; children?: ReactNode }) {
  return (
    <button
      type="button"
      title={user?.email}
      className={cn(
        AVATAR,
        'pressable transition-colors outline-none hover:bg-foreground/[0.16] focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.16]',
        className,
      )}
      {...props}
    >
      {userInitial(user)}
      {children}
    </button>
  );
}

/** The owner's name and email, at the top of an account menu. */
export function AccountLabel({ user }: { user: SessionUser }) {
  return (
    <DropdownMenuLabel className="flex flex-col gap-0.5 font-normal">
      {user.name && <span className="text-sm font-medium">{user.name}</span>}
      <span className="max-w-64 truncate text-xs text-muted-foreground">{user.email}</span>
    </DropdownMenuLabel>
  );
}

/** An account menu's sizes: a step smaller than other menus, like the sidebar it opens from (its side menus too). */
export const ACCOUNT_MENU_CLASS =
  'text-[13px] [&_[role^=menuitem]]:py-1 [&_[role^=menuitem]]:text-[13px] [&_svg]:size-3.5!';

/**
 * What an account menu holds, the same in the sidebar and in the phone's top bar: who's signed in, `extra` (the
 * phone's Undo and Notifications), Billing, Account, Credits, Appearance and Log out. `inline` opens Credits and
 * Appearance under their rows instead of in side menus, which get cut off on a phone.
 */
export function AccountMenuBody({
  onTopUp,
  inline = false,
  extra,
}: {
  onTopUp: () => void;
  inline?: boolean;
  extra?: ReactNode;
}) {
  const user = useCurrentUser();
  const logout = useLogout();
  // OPEN-SOURCE-PLAN OS1.2, OS1.3.7: Billing and Credits are the hosted product's.
  const billing = edition().billing;
  // OS2.2.2: a self-hosted owner's keys for AI, email, photos, Google sign-in and GitHub.
  const singleOwner = useSingleOwner();
  return (
    <>
      {user && (
        <>
          <DropdownMenuLabel className="flex items-center gap-2.5 font-normal">
            <span aria-hidden className={cn(AVATAR, 'size-7 text-[11px]')}>
              {userInitial(user)}
            </span>
            <span className="flex min-w-0 flex-col">
              {user.name && (
                <span className="truncate text-[13px] font-medium text-foreground">
                  {user.name}
                </span>
              )}
              <span className="truncate text-[11px] text-muted-foreground">{user.email}</span>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
        </>
      )}
      {extra && (
        <>
          {extra}
          <DropdownMenuSeparator />
        </>
      )}
      {billing && (
        <DropdownMenuItem asChild>
          <Link to="/billing">
            <CreditCard aria-hidden /> Billing
          </Link>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem asChild>
        <Link to="/account">
          <UserRound aria-hidden /> Account
        </Link>
      </DropdownMenuItem>
      {singleOwner && (
        <DropdownMenuItem asChild>
          <Link to="/keys">
            <KeyRound aria-hidden /> Keys
          </Link>
        </DropdownMenuItem>
      )}
      {billing && <billing.CreditsMenu onTopUp={onTopUp} inline={inline} />}
      <ThemeMenu inline={inline} />
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
        <LogOut aria-hidden /> Log out
      </DropdownMenuItem>
    </>
  );
}

/** The account menu at the bottom of the sidebar: the avatar, name and plan open upward to who's signed in, Billing,
 * Account, Credits and Appearance (each opens a side menu: the balance with Top up, and Light, Dark or Match my device)
 * and Log out. */
export function AccountAvatarMenu() {
  const user = useCurrentUser();
  // OS1.2, OS1.3.7: "Pro plan" hosted; a self-hosted install's one owner has no plan.
  const planLabel = usePlanLabel();
  const billing = edition().billing;
  const name = firstName(user);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const roomy = useMediaQuery(DESKTOP_QUERY);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title={user?.email}
            aria-label={`Your account${name ? `, ${name}` : ''} (${planLabel})`}
            className="group flex h-10 w-full min-w-0 pressable items-center gap-2 rounded-lg px-2 text-left transition-colors outline-none hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.07]"
          >
            <span aria-hidden className={cn(AVATAR, 'size-6 text-[10px]')}>
              {userInitial(user)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-[13.5px] font-semibold">{name || 'Your account'}</span>
              <span className="truncate text-xs text-muted-foreground">{planLabel}</span>
            </span>
            <ChevronsUpDown
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={6}
          // Phones: as wide as the top bar's account menu (w-64), not squeezed to the drawer.
          className={cn(
            roomy ? 'w-(--radix-dropdown-menu-trigger-width) min-w-52' : 'w-64',
            ACCOUNT_MENU_CLASS,
          )}
        >
          {/* Phones (the sidebar is a drawer): Credits and Appearance open in place; a side menu runs off screen. */}
          <AccountMenuBody inline={!roomy} onTopUp={() => setTopUpOpen(true)} />
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Outside the menu: it closes (and unmounts its items) when Top up is picked. */}
      {billing && (
        <billing.TopUpDialog open={topUpOpen} onOpenChange={setTopUpOpen} returnTo="builder" />
      )}
    </>
  );
}
