import { lazy, Suspense } from 'react';
import { Outlet, useLocation } from 'react-router';
import { ShellCard } from '@/features/app-shell/AppShell';
import { SidebarOpenButton } from '@/features/app-shell/SidebarToggle';

// This layout's own component (`Component:`, not `lazy:`, in the router) is eagerly bundled, unlike the pages
// it wraps — so NotificationsBell (Popover + its data) is loaded on demand instead of riding along (F0.6.2).
const NotificationsBell = lazy(() =>
  import('@/features/notifications/NotificationsBell').then((m) => ({
    default: m.NotificationsBell,
  })),
);

/** Projects (and the OrngBot redirect): a card beside the sidebar (BU7), with the sidebar's toggle while it's closed and the
 * notifications. Project settings and Cloud live in the builder's project panel. */
export function AppLayout() {
  const { pathname } = useLocation();

  return (
    <ShellCard>
      <div className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-2 bg-background/85 px-3 backdrop-blur-md">
        <SidebarOpenButton />
        <div className="ml-auto">
          <Suspense fallback={<div className="size-8" />}>
            <NotificationsBell />
          </Suspense>
        </div>
      </div>
      <main
        key={pathname}
        className="mx-auto w-full max-w-6xl flex-1 animate-page px-4 pt-2 pb-12 sm:px-8 sm:pb-16"
      >
        <Outlet />
      </main>
    </ShellCard>
  );
}
