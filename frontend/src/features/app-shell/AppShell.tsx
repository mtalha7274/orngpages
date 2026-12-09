import { type ReactNode, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { cn } from '@/lib/utils';
import { SidebarContent } from './AppSidebar';
import { SideResizeHandle } from './SideResizeHandle';
import { sideScaleStyle, useSideWidthStore } from './side-width-store';
import { NewProjectDialog } from '@/features/onboarding/NewProjectDialog';
import { SIDEBAR_INLINE_QUERY, useSidebarStore } from './sidebar-store';

/**
 * Every signed-in page sits beside the sidebar (BUILDER-UI-PLAN BU7). On wide screens it's part of the page and slides
 * open or shut from its toggle (the choice is remembered); on narrower ones it slides over the page as a drawer and
 * closes on the next navigation. The shell fills the screen, so each page scrolls inside its own area.
 */
export function AppShell() {
  const inline = useMediaQuery(SIDEBAR_INLINE_QUERY);
  const open = useSidebarStore((state) => state.open);
  const drawerOpen = useSidebarStore((state) => state.drawerOpen);
  const setDrawerOpen = useSidebarStore((state) => state.setDrawerOpen);
  const { pathname } = useLocation();
  const scale = useSideWidthStore((state) => state.scales.app);
  const dragging = useSideWidthStore((state) => state.dragging === 'app');

  // The drawer closes once a link in it leads somewhere, and when the screen grows wide enough to show the sidebar.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- runs on purpose when either changes
  useEffect(() => setDrawerOpen(false), [pathname, inline, setDrawerOpen]);

  return (
    <div data-layout="shell" className="group/shell flex min-h-0 flex-1">
      {inline ? (
        <aside
          aria-label="Sidebar"
          inert={!open}
          style={sideScaleStyle(scale)}
          className={cn(
            'relative shrink-0 transition-[width] duration-500 ease-smooth motion-reduce:transition-none',
            open ? 'w-side-panel-scaled bg-sidebar' : 'w-0 overflow-hidden',
            // A hairline marks where the page begins.
            open && 'border-r border-separator',
            // Follows the pointer while it's dragged wider.
            dragging && 'transition-none',
          )}
        >
          <div
            className={cn(
              'h-full w-side-panel-scaled overflow-hidden transition-[opacity,translate] duration-500 ease-smooth motion-reduce:transition-none',
              open ? 'translate-x-0 opacity-100' : '-translate-x-6 opacity-0',
            )}
          >
            <SidebarContent inline />
          </div>
          {open && <SideResizeHandle panel="app" />}
        </aside>
      ) : (
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent
            side="left"
            showCloseButton={false}
            aria-describedby={undefined}
            // Focus the drawer itself, not its close button (which would pop its tooltip at once).
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement | null)?.focus();
            }}
            className="gap-0 bg-sidebar p-0 duration-300 data-[side=left]:w-60 data-[side=left]:sm:max-w-60"
          >
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SidebarContent inline={false} />
          </SheetContent>
        </Sheet>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Outlet />
        {/* MF9.3: New project's popup, opened from the sidebar, search, the projects page or the builder. */}
        <NewProjectDialog />
      </div>
    </div>
  );
}

/** A page beside the sidebar that isn't the builder: the page colour (the sidebar is a shade darker), with its own
 * scroll. */
export function ShellCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-y-auto bg-background',
        className,
      )}
    >
      {children}
    </div>
  );
}
