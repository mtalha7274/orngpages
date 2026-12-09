import { useQuery } from '@tanstack/react-query';
import { LayoutGrid, LayoutTemplate, type LucideIcon, Search } from 'lucide-react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { Link, NavLink, useMatch } from 'react-router';
import { BrandMark } from '@/components/common/BrandMark';
import { Skeleton } from '@/components/ui/skeleton';
import { AccountAvatarMenu } from '@/features/auth/components/AccountAvatarMenu';
import { useBuilderChat } from '@/features/auth/hooks';
import { projectsQuery } from '@/features/projects/api';
import { projectHomePath } from '@/features/projects/home-redirect';
import { cn } from '@/lib/utils';
import { ProjectIcon } from './ProjectIcon';
import { SearchDialog } from './SearchDialog';
import { SidebarCloseButton } from './SidebarToggle';

/** How many recent projects the sidebar lists; the rest are a click away on Projects. */
const RECENT_COUNT = 12;

const ROW =
  'flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] font-semibold outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring/50';
const IDLE = 'text-foreground/75 hover:bg-foreground/[0.05] hover:text-foreground';
const ACTIVE = 'bg-foreground/[0.07] text-foreground';

function NavRow({
  to,
  icon: Icon,
  end,
  onClick,
  children,
}: {
  to: string;
  icon: LucideIcon;
  end?: boolean;
  onClick?: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) => cn(ROW, isActive ? ACTIVE : IDLE)}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {children}
    </NavLink>
  );
}

/**
 * What the sidebar holds, beside the page on wide screens and in a drawer on narrower ones: the brand and a close
 * button, Search, Projects and Templates (New project is on the Projects page, you 2026-12-07), the recent projects, and the account at the bottom.
 */
export function SidebarContent({ inline }: { inline: boolean }) {
  const [searchOpen, setSearchOpen] = useState(false);
  // MCP-FIRST-PLAN MF2.2: no templates while the AI chat is off for this account.
  const templates = useBuilderChat();
  const projects = useQuery(projectsQuery());
  const current = useMatch({ path: '/projects/:projectId', end: false })?.params.projectId;
  const recents = (projects.data ?? [])
    .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, RECENT_COUNT);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 pr-2 pl-3.5">
        <BrandMark to="/projects" className="text-[15px] [&>span]:size-5.5" />
        <SidebarCloseButton inline={inline} />
      </div>

      <nav aria-label="Main" className="flex flex-col gap-0.5 px-2 pt-2">
        <button type="button" onClick={() => setSearchOpen(true)} className={cn(ROW, IDLE)}>
          <Search aria-hidden className="size-4 shrink-0" />
          Search
        </button>
        <NavRow to="/projects" icon={LayoutGrid} end>
          Projects
        </NavRow>
        {templates && (
          <NavRow to="/onboarding/templates" icon={LayoutTemplate}>
            Templates
          </NavRow>
        )}
      </nav>

      <section aria-labelledby="sidebar-recents" className="mt-6 flex min-h-0 flex-1 flex-col">
        <h2
          id="sidebar-recents"
          className="px-4.5 pb-1 text-xs font-semibold text-muted-foreground"
        >
          Recents
        </h2>
        {/* Only the list scrolls, both ways: rows are as wide as the longest name (VS Code style), so a long name
            is read by scrolling sideways instead of being cut off. */}
        <div className="min-h-0 flex-1 overflow-auto">
          <ul className="w-max min-w-full px-2 pb-2">
            {projects.isPending
              ? [0, 1, 2].map((index) => (
                  <li key={index} className="px-2.5 py-2">
                    <Skeleton className="h-4 w-3/4" />
                  </li>
                ))
              : recents.map((project) => (
                  <li key={project.id}>
                    <Link
                      to={projectHomePath(project)}
                      aria-current={project.id === current ? 'page' : undefined}
                      className={cn(ROW, project.id === current ? ACTIVE : IDLE)}
                    >
                      <ProjectIcon project={project} />
                      <span className="flex-1 whitespace-nowrap">{project.name}</span>
                    </Link>
                  </li>
                ))}
            {projects.isSuccess && recents.length === 0 && (
              <li className="px-2.5 py-1.5 text-[13.5px] text-muted-foreground">No projects yet</li>
            )}
          </ul>
        </div>
      </section>

      <div className="shrink-0 border-t border-separator p-2">
        <AccountAvatarMenu />
      </div>

      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
