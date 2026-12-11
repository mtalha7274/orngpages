import type { Project } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, LayoutGrid, Plus, Undo2 } from 'lucide-react';
import { lazy, type ReactNode, Suspense } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ChatTools } from '@/features/agent/components/ChatTools';
import type { useCurrentSession } from '@/features/agent/use-sessions';
import { NotificationsBell } from '@/features/notifications/NotificationsBell';
import { PreviewAddressBar } from '@/features/preview/PreviewAddressBar';
import type { PreviewDevice } from '@/features/preview/preview-types';
import { projectsQuery } from '@/features/projects/api';
import { projectHomePath } from '@/features/projects/home-redirect';
import { SITE_STATUS_LABEL, siteStatus } from '@/features/projects/site-status';
import { cn } from '@/lib/utils';
import { PublishButton } from '@/features/publish/PublishButton';
import { can } from '@/features/projects/access';
import { ShareMenu } from '@/features/share/ShareMenu';
import { SidebarToggleButton } from '@/features/app-shell/SidebarToggle';
import { TABLET_CHAT_PX, useChatWidthStore } from './chat-width-store';
import { useChatTabs } from './ChatOffPanel';
import { CoachMark } from './CoachMark';
import { DeviceToggle } from './DeviceToggle';
import type { useSectionSelect } from './use-section-select';
import { useUndo } from './use-undo';
import { useNewProjectClick } from '@/features/onboarding/NewProjectDialog';
import { type BuilderView, ViewToggle } from './ViewToggle';

// CODE-EXPORT-PLAN CE1.2: only the Code view shows these, so they load with it, not with the builder.
const DownloadButton = lazy(async () => ({
  default: (await import('@/features/code-export/DownloadButton')).DownloadButton,
}));
const GitHubButton = lazy(async () => ({
  default: (await import('@/features/github/GitHubButton')).GitHubButton,
}));

interface TopBarProps {
  project: Project;
  sessions: ReturnType<typeof useCurrentSession>;
  /** Phones: one row with the site switcher and the actions (the chat's History sits above the chat, the credits in
   * the account menu). */
  compact?: boolean;
  /** How wide the chat is beside the preview: the resizable desktop panel, or the tablet's fixed column. */
  chatSide?: 'resizable' | 'fixed';
  view: BuilderView;
  device: PreviewDevice;
  onDeviceChange: (device: PreviewDevice) => void;
  select: ReturnType<typeof useSectionSelect>;
}

/** The part of the bar above the chat, exactly as wide as the chat (it follows a drag of the divider). */
function ChatSide({ fixed, children }: { fixed: boolean; children: ReactNode }) {
  const percent = useChatWidthStore((state) => state.percent);
  return (
    <div
      className="flex h-full min-w-0 shrink-0 items-center gap-1 pr-2 pl-3"
      style={{ width: fixed ? TABLET_CHAT_PX : `${percent}%` }}
    >
      {children}
    </div>
  );
}

/**
 * Split along the chat's edge. Above the chat: the site switcher, then the credits and chat history. Above the
 * preview: Preview | Site at its start, the device and the page's address centered (the address is what gives way
 * when the preview narrows), and Undo, notifications, Share and Publish on the right (your account is at the bottom of the sidebar, BU7; phones also
 * get the account avatar here, with Undo and notifications). The sidebar's toggle sits
 * first, before the project name. The site's status lives in the
 * Publish button's label. Phones get one row: the site switcher and the actions.
 */
export function TopBar({
  project,
  sessions,
  compact = false,
  chatSide = 'resizable',
  view,
  device,
  onDeviceChange,
  select,
}: TopBarProps) {
  const navigate = useNavigate();
  const { data: projects } = useQuery(projectsQuery());
  // MF9.3: with the AI chat off, New project asks the owner's AI to make it (a popup).
  const newProject = useNewProjectClick();
  const { canUndo, pending, summary, runUndo } = useUndo(project.id);
  // With the "Your AI" and "AI chat" tabs, the chat's tools sit under the tabs instead.
  const chatTabs = useChatTabs();
  // Phones: the account is in the sidebar's drawer, Notifications in the bar and Undo beside the chat's tools.
  // A slim bar where every control is as tall as the credits pill (28px), on phones too.
  const iconSize = 'size-7';
  const textHeight = 'h-7';

  const siteSwitcher = (
    // MULTI-PROJECT M3.3: always there, so a second site is one click away.
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          // `shrink` overrides the button's shrink-0, so a long name truncates instead of running into the bar.
          className={cn('min-w-0 shrink gap-1 px-2', textHeight)}
          aria-label="Switch project"
        >
          <span className="truncate font-semibold">{project.name}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        {/* New project and All projects first: they stay in reach however many projects there are. */}
        <DropdownMenuItem asChild>
          <Link to="/onboarding/new" onClick={newProject}>
            <Plus aria-hidden /> New project
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/projects">
            <LayoutGrid aria-hidden /> All projects
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Your projects
        </DropdownMenuLabel>
        {/* A long list scrolls on its own, under the label. */}
        <div className="max-h-[min(55vh,26rem)] overflow-y-auto overscroll-contain">
          {(projects ?? [project]).map((entry) => {
            const entryStatus = siteStatus(entry);
            return (
              <DropdownMenuItem
                key={entry.id}
                onSelect={() => void navigate(projectHomePath(entry))}
                className={cn(entry.id === project.id && 'font-semibold')}
              >
                <span
                  aria-hidden
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    entryStatus === 'live' || entryStatus === 'live-unpublished'
                      ? 'bg-success'
                      : entryStatus === 'offline'
                        ? 'bg-warning'
                        : 'bg-muted-foreground/50',
                  )}
                />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                <span className="sr-only">({SITE_STATUS_LABEL[entryStatus]})</span>
              </DropdownMenuItem>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const actions = (
    <div className="flex shrink-0 items-center gap-1">
      {compact ? null : (
        <>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={iconSize}
                aria-label="Undo"
                disabled={!canUndo || pending}
                onClick={() => void runUndo()}
              >
                <Undo2 aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{summary ?? 'Nothing to undo yet'}</TooltipContent>
          </Tooltip>
          <NotificationsBell className={iconSize} />
        </>
      )}

      {/* The live address, ready to copy or post anywhere (it replaced the address pill, L4.1). */}
      <ShareMenu project={project} compact={compact} className={compact ? iconSize : textHeight} />

      {/* On phones, beside it would cover the site name; under it, it hangs over the tabs instead. */}
      <CoachMark
        id="publish"
        message="Happy with it? Publish when you're ready"
        placement={compact ? 'bottom' : 'left'}
        align="end"
      >
        <PublishButton project={project} className={textHeight} />
      </CoachMark>

      {/* Phones: the notifications bell where the account used to be; the account is in the sidebar (its drawer). */}
      {compact && <NotificationsBell className={iconSize} />}
      {/* Outside the menu: it closes (and unmounts its items) when Top up is picked. */}
    </div>
  );

  if (compact) {
    return (
      <header className="relative z-10 flex h-11 shrink-0 items-center justify-between gap-3 border-b border-separator bg-background/85 px-3 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-1">
          <SidebarToggleButton />
          {siteSwitcher}
        </div>
        {actions}
      </header>
    );
  }

  return (
    // No line under it: the chat runs up into the bar, and the preview below has its own rounded edge.
    <header className="relative z-10 flex h-11 shrink-0 items-center bg-background/85 backdrop-blur-md">
      <ChatSide fixed={chatSide === 'fixed'}>
        <SidebarToggleButton />
        {siteSwitcher}
        {!chatTabs && <ChatTools sessions={sessions} className="ml-auto" />}
      </ChatSide>

      <div className="flex h-full min-w-0 flex-1 items-center gap-2 px-3">
        {/* Preview | Site first, right at the chat's edge. Its side and the actions' side share the room
         * equally, so the address between them sits centered over the preview. */}
        <div className="flex min-w-max flex-1 basis-0 items-center">
          <ViewToggle
            projectId={project.id}
            view={view}
            showCode={project.codeView !== false && can(project, 'code')}
            showTerminal={project.terminal === true && can(project, 'owner')}
          />
        </div>
        {view === 'code' ? (
          // CE1.2: in the Code view, the device and address give way to Download and GitHub.
          <div className="flex min-w-0 animate-rise items-center gap-1">
            <Suspense fallback={null}>
              <DownloadButton project={project} />
              <GitHubButton project={project} />
            </Suspense>
          </div>
        ) : (
          <div
            className={cn(
              'flex min-w-0 items-center gap-1 transition-opacity duration-300',
              view !== 'preview' && 'pointer-events-none invisible opacity-0',
            )}
          >
            <DeviceToggle device={device} onChange={onDeviceChange} />
            <PreviewAddressBar
              projectId={project.id}
              path={select.pagePath}
              onNavigate={(path) => select.sendToPreview('preview:navigate', { path })}
              onReload={() => select.sendToPreview('preview:history', { action: 'reload' })}
            />
          </div>
        )}
        <div className="flex min-w-max flex-1 basis-0 justify-end">{actions}</div>
      </div>
    </header>
  );
}
