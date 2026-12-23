import { CAPABILITIES, offeredCapabilities } from '@repo/shared/app';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { CapabilityPalette } from '@/features/capabilities/CapabilityPalette';
import { CAPABILITY_ICONS, SETTINGS_ICON } from '@/features/capabilities/capability-icons';
import { SUPABASE_ICON } from '@/features/backend/SupabaseMark';
import { useHasBackendPage, useWarmBackend } from '@/features/backend/use-backend-page';
import { CAPABILITY_UI } from '@/features/capabilities/capability-ui';
import { SideResizeHandle } from '@/features/app-shell/SideResizeHandle';
import { sideScaleStyle, useSideWidthStore } from '@/features/app-shell/side-width-store';
import { SIDEBAR_INLINE_QUERY, useSidebarStore } from '@/features/app-shell/sidebar-store';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useChatWidthStore } from './chat-width-store';
import { useProject } from '@/features/projects/use-project';
import { can, canOpenPanelTab } from '@/features/projects/access';
import { cn } from '@/lib/utils';

interface SitePanelProps {
  projectId: string;
}

const tabClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    // Phones: a row as tall as the bar above it (28px, like the credits pill); a sidebar from tablets up.
    'flex h-7 shrink-0 pressable items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-foreground transition-colors md:h-8 md:gap-2.5 md:rounded-lg md:px-2.5 md:text-sm',
    isActive ? 'bg-foreground/[0.08]' : 'hover:bg-foreground/[0.05]',
  );

/** A Material Icon Theme icon at the row's icon size (it keeps its own colours). */
function PanelIcon({ src }: { src: string }) {
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      width={16}
      height={16}
      draggable={false}
      className="size-3.5 shrink-0 select-none md:size-[17px]"
    />
  );
}

/**
 * Project settings, the owner's Supabase (always there where it can be connected, never a capability to add:
 * EXTERNAL-BACKEND-PLAN EB6.7) and the capabilities that are on (CAPABILITIES-PLAN CB4) beside the chat; tabs run
 * across the top on phones. Database, Users, Secrets and the rest appear once they're turned on, by the owner from "Add capability"
 * (⌘K) or by the AI when a request needs one.
 */
export function SitePanel({ projectId }: SitePanelProps) {
  const project = useProject();
  const base = `/projects/${projectId}`;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const scale = useSideWidthStore((state) => state.scales.project);
  const appScale = useSideWidthStore((state) => state.scales.app);
  const appSidebarInline = useMediaQuery(SIDEBAR_INLINE_QUERY);
  const appSidebarFolded = useSidebarStore((state) => appSidebarInline && !state.open);
  // The sidebar folds only where the builder splits chat and page by percent (both from 1024px): the chat takes its
  // percent of the width the sidebar frees, the page the rest.
  const chatPercent = useChatWidthStore((state) => state.percent);
  const enabled = project.capabilities ?? [];
  // A retired capability (the store, STORE-REMOVAL-PLAN SX2) has no tab, even on a project that had it on.
  // TEAMS-PLAN TM1.5: someone the project is shared with sees only the pages their rights open.
  const views = offeredCapabilities().filter(
    (id) =>
      enabled.includes(id) &&
      CAPABILITY_UI[id].path &&
      canOpenPanelTab(project, CAPABILITY_UI[id].path),
  );
  const canAdd = can(project, 'code');
  const backendPage = useHasBackendPage(projectId);
  useWarmBackend(projectId, can(project, 'code'));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (canAdd && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canAdd]);

  return (
    // The page a step lighter than the chat, and its tabs a step lighter again: two clear areas beside the chat.
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-lifted md:flex-row">
      <nav
        aria-label="Project"
        style={sideScaleStyle(scale)}
        // From tablets up: a hairline between the menu and its page, like the app's sidebar, and a handle to widen it.
        className="relative flex shrink-0 gap-1 overflow-x-auto border-b border-separator bg-rail px-3 py-1.5 md:w-side-panel-scaled md:flex-col md:gap-0 md:overflow-visible md:border-r md:border-b-0 md:px-3 md:py-3"
      >
        <NavLink to={`${base}/settings`} className={tabClass}>
          <PanelIcon src={SETTINGS_ICON} />
          Settings
        </NavLink>
        {backendPage && (
          <NavLink
            to={`${base}/backend`}
            className={({ isActive }) =>
              cn(
                tabClass({ isActive }),
                'motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in',
              )
            }
          >
            <PanelIcon src={SUPABASE_ICON} />
            Supabase
          </NavLink>
        )}
        {views.length > 0 && (
          <span className="hidden px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase md:block">
            Capabilities
          </span>
        )}
        {views.map((id) => {
          return (
            <NavLink key={id} to={`${base}/${CAPABILITY_UI[id].path}`} className={tabClass}>
              <PanelIcon src={CAPABILITY_ICONS[id]} />
              {CAPABILITIES[id].label}
            </NavLink>
          );
        })}
        {canAdd && (
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="group flex h-7 shrink-0 pressable items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-foreground/[0.05] md:mt-2 md:h-8 md:gap-2.5 md:rounded-lg md:text-sm"
          >
            <Plus aria-hidden className="size-3.5 md:size-[17px]" />
            Add capability
          </button>
        )}
        <SideResizeHandle panel="project" className="hidden md:block" />
      </nav>
      {/* Like the Code view: the menu on the rail colour, the page on the page colour (the editor's). Its cards take the
          menu's colour: `--card` is the rail here, so every card on the page matches (menus and dialogs open
          outside it and keep their own). */}
      <div
        // Folding the app's sidebar gives the page its width back as padding (half each side), gliding with the
        // sidebar, so the cards keep their width instead of stretching.
        style={{
          paddingInline: appSidebarFolded
            ? `calc(var(--spacing-side-panel) * ${appScale * (1 - chatPercent / 100)} / 2)`
            : 0,
        }}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background transition-[padding] duration-500 ease-smooth [--card:var(--rail)] motion-reduce:transition-none"
      >
        {/* Some room on each side from tablets up, and a cap so the cards never stretch on very wide screens. The page
            fills the height; a note above it stays as tall as its words. */}
        <div className="mx-auto flex min-h-full w-full max-w-4xl animate-page flex-col md:px-4 [&>:not([role=note])]:flex-1">
          <Outlet />
        </div>
      </div>
      <CapabilityPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
