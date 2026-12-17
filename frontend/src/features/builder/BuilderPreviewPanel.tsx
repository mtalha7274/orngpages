import type { Project } from '@repo/shared';
import { stillWorking } from '@repo/shared/mcp';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from '@/lib/toast';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { AgentAvatar } from '@/components/agent/AgentAvatar';
import { InlineError } from '@/components/common/InlineError';
import { projectBuildKind, useBuildStatusLog, useNow } from '@/features/agent/build-status';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { useLiveStore, useProjectLive } from '@/features/agent/live-store';
import { codePreviewQuery } from '@/features/code/api';
import { SelectionPopover } from '@/features/content-edit/SelectionPopover';
import { useInlineTextSave } from '@/features/content-edit/use-inline-text-save';
import { CodePreviewFrame } from '@/features/preview/CodePreviewFrame';
import type { PreviewDevice, PreviewHighlightRequest } from '@/features/preview/preview-types';
import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';
import { reportError } from '@/lib/sentry';
import { useBuilderChat } from '@/features/auth/hooks';
import { currentApp } from '@/features/project-log/ProjectLogPanel';
import { projectLogQuery } from '@/features/project-log/api';
import { appSavedFiles, FirstBuildProgress, OwnAiBuildProgress } from './FirstBuildProgress';
import { PreviewToolbar } from './PreviewToolbar';
import type { useSectionSelect } from './use-section-select';

/** The strip under a phone's page that holds the floating toolbar (the 38px toolbar and its gaps). */
const TOOLBAR_STRIP_PX = 64;

interface BuilderPreviewPanelProps {
  project: Project;
  device: PreviewDevice;
  select: ReturnType<typeof useSectionSelect>;
  /** Bumped by the top bar's Reload button (F8.6.3). */
  reloadToken?: number;
  className?: string;
  /** False while the panel is mounted but not on screen (the mobile Chat tab): change highlights wait until it's
   * shown instead of playing where nobody sees them (F8.3.4). */
  visible?: boolean;
  /** More buttons for the floating toolbar (the page picker on phones, where the top bar has no room for it). */
  toolbarExtra?: ReactNode;
  /** The toolbar sits in a strip under the page instead of over it (phones: an app's tab bar is at the bottom). */
  toolbarBelow?: boolean;
}

/** The builder's preview: the live page, its floating Select / Edit text toolbar and the selection's actions. The
 * address bar and device size live in the top bar. */
export function BuilderPreviewPanel({
  project,
  device,
  select,
  reloadToken,
  className,
  visible = true,
  toolbarExtra,
  toolbarBelow = false,
}: BuilderPreviewPanelProps) {
  const page = useQuery(codePreviewQuery(project.id));
  const queryClient = useQueryClient();
  const live = useProjectLive(project.id);
  const { pendingHighlight } = live;
  const workingSteps = Object.values(live.working);
  const working = workingSteps.length > 0;
  const runningStep = workingSteps.find((step): step is string => Boolean(step));
  const textSave = useInlineTextSave(project.id, select.sendToPreview);
  // PROTOTYPE-QUALITY-PLAN PQ3: until the first build has run, a building canvas instead of the site (never the
  // template or a half-built page). The project says so, so a refresh mid-build shows the canvas again.
  // MCP-FIRST-PLAN MF1.5: without the AI chat no first build runs, so the base project shows as it is.
  const builderChat = useBuilderChat();
  const notReady = project.firstSiteReady === false;
  // The project's log says whether a connected AI (ChatGPT, Claude…) is building it, and whether it saved yet.
  const log = useQuery({ ...projectLogQuery(project.id), enabled: notReady });
  const now = useNow();
  const appSaved = appSavedFiles(log.data?.entries);
  const appWorking = stillWorking(log.data?.working?.[0], now);
  // MF4.12: the connected AI's own canvas (who's building, for how long) until it saves its first change, unless the
  // owner asks to see the page. With the chat off that's every first build; with it on, whenever the connected AI is
  // the one working (2026-12-08: the chat's canvas said "Tell the AI in the chat" all through ChatGPT's build).
  const ownAiFirst = notReady && (!builderChat || (appWorking && !working));
  const [showPage, setShowPage] = useState(false);
  const waitingForAi = ownAiFirst && !appSaved && !showPage;
  // Our builder's first build: its canvas until it saves. A site the connected AI already saved shows at once.
  const firstBuild = builderChat && notReady && !ownAiFirst && !appSaved;
  // BUILDER-ENHANCEMENTS J9: where the build really is, in code's words (never the model's tool labels).
  const statusLog = useBuildStatusLog(project.id);
  const latestStatus = statusLog.at(-1);
  const buildKind =
    latestStatus?.kind ??
    // A connected AI's project has no intake intent: visitor accounts make it an app.
    (ownAiFirst && project.capabilities?.includes('users') ? 'app' : projectBuildKind(project));
  // J9/J10: after the first build, a refused change leaves the preview as it was; the pill says so.
  const pillText =
    latestStatus?.phase === 'fix' && !latestStatus.firstBuild
      ? `Your ${buildKind} is as it was. Fixing the new version`
      : (runningStep ?? 'Working on your page…');
  // When a run ends, the project is read again: the site fades in once its first build has run.
  const wasWorkingRef = useRef(working);
  useEffect(() => {
    if (wasWorkingRef.current && !working) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id), exact: true });
    }
    wasWorkingRef.current = working;
  }, [working, project.id, queryClient]);

  // A9.1: edits from *any* chat, in any window, reach this preview through `/events`. The chat stream that
  // made the change usually got here first; `recordChange` skips it then.
  useServerEvent('page.updated', (event) => {
    if (event.projectId !== project.id) {
      return;
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.code(project.id) });
    // A rename in site.json renames the project too (shown in the top bar).
    void queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id), exact: true });
    if (event.changeSetId) {
      useLiveStore.getState().recordChange(project.id, {
        changeSetId: event.changeSetId,
        contentVersion: event.contentVersion,
        sectionIds: event.affectedSectionIds ?? [],
      });
    }
  });
  const [renderedVersion, setRenderedVersion] = useState(0);
  const [highlight, setHighlight] = useState<PreviewHighlightRequest | null>(null);
  const nonceRef = useRef(0);

  // Once the iframe has actually rendered the version this change touched, tell it what to highlight (F8.3.1).
  useEffect(() => {
    if (!visible || !pendingHighlight || renderedVersion < pendingHighlight.contentVersion) {
      return;
    }
    // MF11.9: a card's "Show on page" opens its page first.
    if (pendingHighlight.path) select.setPagePath(pendingHighlight.path);
    nonceRef.current += 1;
    setHighlight({
      sectionIds: pendingHighlight.sectionIds,
      scroll: true,
      nonce: nonceRef.current,
    });
    useLiveStore.getState().clearPendingHighlight(project.id);
    // `select` is a fresh object each render; only its page setter is used, once per highlight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingHighlight, renderedVersion, project.id, visible]);

  const { selectedElement, selectionRect } = select;

  return (
    <div className={className ?? 'flex min-h-0 flex-1 flex-col'}>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-lifted">
        {firstBuild && (
          <FirstBuildProgress
            kind={buildKind}
            log={statusLog}
            working={working}
            stopped={project.firstBuildStopped === true}
            onContinue={() => useDraftPrefillStore.getState().sendNow('Continue', project.id)}
          />
        )}
        {waitingForAi && (
          <OwnAiBuildProgress
            kind={buildKind}
            working={log.data?.working?.[0]}
            app={currentApp(log.data)}
            onShowPage={() => setShowPage(true)}
          />
        )}
        {working && !firstBuild && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center"
          >
            <span className="flex animate-in items-center gap-2.5 rounded-full bg-ink/90 py-1.5 pr-4 pl-1.5 text-sm font-medium text-paper shadow-elevated backdrop-blur-sm duration-500 ease-spring zoom-in-90 fade-in slide-in-from-top-3">
              <AgentAvatar size="sm" state="thinking" tone="light" />
              <span key={pillText} className="animate-in duration-300 fade-in">
                {pillText}
              </span>
            </span>
          </div>
        )}
        {firstBuild || waitingForAi ? null : page.isPending ? (
          <FullPageSpinner />
        ) : page.isError ? (
          <div className="flex h-full items-center justify-center p-4">
            <InlineError message="Your project didn't load." onRetry={() => void page.refetch()} />
          </div>
        ) : (
          <CodePreviewFrame
            // The site fades in once the first build has run.
            className="h-full animate-in duration-700 fade-in"
            preview={page.data ?? null}
            title="Your project"
            mode="interactive"
            device={device}
            toolbarRoom={toolbarBelow && page.isSuccess ? TOOLBAR_STRIP_PX : 0}
            tool={select.tool}
            highlight={highlight}
            editingSectionIds={live.editingSectionIds}
            reloadToken={reloadToken}
            commands={select.previewCommands}
            onMessage={(message) => {
              if (message.type === 'preview:rendered') {
                setRenderedVersion(message.payload.contentVersion);
              } else if (message.type === 'preview:page-changed') {
                select.setPagePath(message.payload.path);
                select.clearSelection();
              } else if (message.type === 'preview:element-selected') {
                const { rect, additive, ...element } = message.payload;
                select.selectElement(element, rect, additive, page.data?.versionId ?? null);
              } else if (message.type === 'preview:selection-rect') {
                select.setSelectionRect(message.payload.rect);
              } else if (message.type === 'preview:selection-cleared') {
                select.clearSelection();
              } else if (message.type === 'preview:remove-requested') {
                select.requestRemove();
              } else if (message.type === 'preview:text-commit') {
                textSave.commit(message.payload);
              } else if (message.type === 'preview:tool-exited') {
                select.setTool(null);
              } else if (message.type === 'preview:navigation-blocked') {
                toast('Links open on your live project');
              } else if (message.type === 'preview:error') {
                reportError(new Error(`Code preview failed to render: ${message.payload.message}`));
              }
            }}
          />
        )}
        {select.tool === 'select' && selectedElement && selectionRect && (
          <SelectionPopover
            // A new selection starts fresh (its link field closed); the same element after a save keeps it.
            key={`${selectedElement.sectionId}:${selectedElement.source ?? ''}:${selectedElement.iteration ?? ''}:${selectedElement.kind}`}
            projectId={project.id}
            element={selectedElement}
            rect={selectionRect}
            pagePath={select.pagePath}
            onPreviewCommand={select.sendToPreview}
            removeNonce={select.removeNonce}
            onElementChange={select.updateSelectedElement}
            onAskAi={select.focusComposer}
            onClose={() => {
              select.clearSelection();
              select.sendToPreview('preview:clear-selection');
            }}
          />
        )}
        {!firstBuild && page.isSuccess && (
          <PreviewToolbar
            tool={select.tool}
            onToggle={select.toggleTool}
            saveState={textSave.saveState}
          >
            {toolbarExtra}
          </PreviewToolbar>
        )}
      </div>
    </div>
  );
}
