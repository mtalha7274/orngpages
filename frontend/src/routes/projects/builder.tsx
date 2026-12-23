import { useEffect } from 'react';
import { useMatch, useNavigate, useSearchParams } from 'react-router';
import { edition } from '@/edition/registry';
import { CAPABILITY_UI } from '@/features/capabilities/capability-ui';
import { DesktopLayout } from '@/features/builder/DesktopLayout';
import { MobileLayout } from '@/features/builder/MobileLayout';
import { TabletLayout } from '@/features/builder/TabletLayout';
import { TopBar } from '@/features/builder/TopBar';
import type { BuilderView } from '@/features/builder/ViewToggle';
import { useBuilderShortcuts } from '@/features/builder/use-builder-shortcuts';
import { usePreviewDevice } from '@/features/builder/use-preview-device';
import { useSectionSelect } from '@/features/builder/use-section-select';
import { useUndo } from '@/features/builder/use-undo';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { stopSession } from '@/features/agent/use-agent-chat';
import { useProjectLive } from '@/features/agent/live-store';
import { useCurrentSession } from '@/features/agent/use-sessions';
import { LeaveCodeGuard } from '@/features/code/LeaveCodeGuard';
import { useProject } from '@/features/projects/use-project';
import { askOwner, can, canOpenPanelTab } from '@/features/projects/access';
import { toast } from '@/lib/toast';
import { useCanAskAi } from '@/features/auth/hooks';
import { useMediaQuery } from '@/hooks/use-media-query';

const DESKTOP_QUERY = '(min-width: 1024px)';
const TABLET_UP_QUERY = '(min-width: 768px)';

/** The project panel's tabs (`SitePanel`), by their first path segment: settings plus every capability's page. */
const PANEL_TABS = new Set([
  'settings',
  // EXTERNAL-BACKEND-PLAN EB6.17: not a capability: the project's own Supabase and GitHub.
  'integrations',
  ...Object.values(CAPABILITY_UI).flatMap((ui) => (ui.path ? [ui.path] : [])),
]);

export function Component() {
  // OS1.3.7: the hosted product's plan banner; none self-hosted.
  const BuilderBanner = edition().billing?.BuilderBanner;
  const project = useProject();
  const canAskAi = useCanAskAi();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const isTabletUp = useMediaQuery(TABLET_UP_QUERY);
  const sessions = useCurrentSession(project.id);
  const live = useProjectLive(project.id);
  const currentSessionId = sessions.current?.id ?? null;
  const undo = useUndo(project.id);
  const select = useSectionSelect();
  const [device, setDevice] = usePreviewDevice('desktop');
  const [searchParams, setSearchParams] = useSearchParams();
  // Every tab of the project panel (router: the builder's children) shows the panel; the bare builder shows the preview.
  const tab = useMatch({ path: '/projects/:projectId/:tab', end: false })?.params.tab;
  const view: BuilderView =
    tab === 'code'
      ? 'code'
      : tab === 'terminal'
        ? 'terminal'
        : tab && PANEL_TABS.has(tab)
          ? 'manage'
          : 'preview';
  const navigate = useNavigate();
  // CODE-EXPORT-PLAN CE9.2: the server can turn the Code view off; its address then opens the preview. TEAMS-PLAN
  // TM1.5: the same for someone the project is shared with who may not change its code.
  const codeView = project.codeView !== false && can(project, 'code');
  // OS5: the same for the Terminal on an install without it (and for anyone but the owner).
  const terminal = project.terminal === true && can(project, 'owner');
  // A page of the panel this person's rights don't open (a saved link): its settings instead, saying who to ask.
  const closed = tab !== undefined && !canOpenPanelTab(project, tab);
  useEffect(() => {
    if ((!codeView && view === 'code') || (!terminal && view === 'terminal')) {
      void navigate(`/projects/${project.id}`, { replace: true });
    } else if (closed) {
      toast(`Ask ${askOwner(project)} to open this for you`);
      void navigate(`/projects/${project.id}/settings`, { replace: true });
    }
  }, [codeView, terminal, closed, view, navigate, project]);

  // ?welcome=1 (set by F5.4.2 on applying a design): the welcome message is already the newest, so the
  // message list's default stick-to-bottom behavior scrolls to it. Drop the param once we've used it (F6.5.1).
  // ?ask=<text> (RE-ENGAGEMENT-PLAN RE4: the monthly report's "Fix it with AI"): the chat starts with it typed, not
  // sent, so the owner decides.
  useEffect(() => {
    const ask = searchParams.get('ask')?.trim().slice(0, 2000);
    // YOUR-AI-PLAN YA3.6: typed into the chat, or the message field to the owner's own AI.
    if (ask && canAskAi) {
      useDraftPrefillStore.getState().prefill(ask, project.id);
    }
    if (searchParams.has('welcome') || searchParams.has('ask')) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('welcome');
          next.delete('ask');
          return next;
        },
        { replace: true },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useBuilderShortcuts({
    onFocusComposer: () => document.getElementById('chat-composer')?.focus(),
    onStop: () => {
      if (currentSessionId) {
        void stopSession(project.id, currentSessionId);
      }
    },
    canStop: currentSessionId !== null && currentSessionId in live.working,
    onUndo: () => void undo.runUndo(),
    canUndo: undo.canUndo,
    onExitTool: () => select.setTool(null),
    toolActive: select.tool !== null,
    // CE1.10: Alt/Option+C opens the Code view, and from it goes back to the preview.
    onToggleCode: codeView
      ? () =>
          void navigate(
            view === 'code' ? `/projects/${project.id}` : `/projects/${project.id}/code`,
          )
      : undefined,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* No visible page title: the top bar already shows the project name (F6.2.1). This is only for the
       * route-change focus/announcement convention (F1.2.6). */}
      <h1 className="sr-only">Builder</h1>
      {BuilderBanner && <BuilderBanner project={project} />}
      <LeaveCodeGuard projectId={project.id} />
      <TopBar
        project={project}
        sessions={sessions}
        compact={!isTabletUp}
        chatSide={isDesktop ? 'resizable' : 'fixed'}
        view={view}
        device={device}
        onDeviceChange={setDevice}
        select={select}
      />
      {isDesktop ? (
        <DesktopLayout
          project={project}
          sessions={sessions}
          select={select}
          device={device}
          view={view}
        />
      ) : isTabletUp ? (
        <TabletLayout
          project={project}
          sessions={sessions}
          select={select}
          device={device}
          view={view}
        />
      ) : (
        <MobileLayout project={project} sessions={sessions} select={select} view={view} />
      )}
    </div>
  );
}
