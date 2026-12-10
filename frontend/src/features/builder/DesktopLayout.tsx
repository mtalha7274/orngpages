import type { Project } from '@repo/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Outlet } from 'react-router';
import {
  getPanelGroupElement,
  type ImperativePanelGroupHandle,
  Panel,
  PanelGroup,
  PanelResizeHandle,
} from 'react-resizable-panels';
import type { useCurrentSession } from '@/features/agent/use-sessions';
import type { PreviewDevice } from '@/features/preview/preview-types';
import { cn } from '@/lib/utils';
import { BuilderPreviewPanel } from './BuilderPreviewPanel';
import { DEFAULT_CHAT_PERCENT, useChatWidthStore } from './chat-width-store';
import { SitePanel } from './SitePanel';
import type { useSectionSelect } from './use-section-select';
import type { BuilderView } from './ViewToggle';
import { ChatSlot } from './ChatOffPanel';
import { KeptTerminal } from '@/features/terminal/KeptTerminal';

// Bumped whenever the panel order changes (v2: preview first; v3: chat first), or saved sizes would apply inverted.
const LAYOUT_KEY = 'orngpages-builder-panels-v3';
// The chat's narrowest and widest. The narrowest is in pixels, so a wider builder (the sidebar closed) never pushes it
// wider; the widest is a share, so the preview always keeps half.
const MIN_CHAT_PX = 300;
const MAX_CHAT_PERCENT = 50;
const GROUP_ID = 'builder-panels';

/** The chat's narrowest as a share of the builder's width (until it's measured: 25%). */
function minPercent(groupPx: number): number {
  return groupPx > 0 ? Math.min(MAX_CHAT_PERCENT, (MIN_CHAT_PX / groupPx) * 100) : 25;
}

/**
 * The chat keeps its width in pixels when the builder's own width changes (the app sidebar collapsing or opening, the
 * window resizing): only the preview takes up the difference. Panels size in percent, so on each width change the
 * chat's percent is recomputed from its last width. Only a drag (or the saved size on load) changes that width.
 */
export function useSteadyChatWidth(setChatPercent: (percent: number) => void) {
  const group = useRef<ImperativePanelGroupHandle>(null);
  const chatPx = useRef<number | null>(null);
  const dragging = useRef(false);
  // State, not a ref: the chat's narrowest share follows it, and the re-layout waits for that to apply.
  const [groupPx, setGroupPx] = useState(0);
  const groupPxRef = useRef(0);

  useEffect(() => {
    const element = getPanelGroupElement(GROUP_ID);
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (width > 0) setGroupPx(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // After the render that gave the chat panel its new narrowest share (a child's layout effect, so already applied).
  useLayoutEffect(() => {
    if (!groupPx || !group.current) return;
    groupPxRef.current = groupPx;
    if (chatPx.current === null) {
      // The saved size, read once the builder has a width.
      chatPx.current = ((group.current.getLayout()[0] ?? 0) / 100) * groupPx;
      return;
    }
    const percent = Math.min(
      MAX_CHAT_PERCENT,
      Math.max(minPercent(groupPx), (chatPx.current / groupPx) * 100),
    );
    group.current.setLayout([percent, 100 - percent]);
  }, [groupPx]);

  const onLayout = (layout: number[]) => {
    const percent = layout[0] ?? DEFAULT_CHAT_PERCENT;
    // The top bar's chat side follows the chat's width, saved size and drags included.
    setChatPercent(percent);
    // Only drags set the chat's width; our own re-layouts on resize don't.
    if (dragging.current && groupPxRef.current) {
      chatPx.current = (percent / 100) * groupPxRef.current;
    }
  };
  const onDragging = (active: boolean) => {
    dragging.current = active;
  };
  return { group, onLayout, onDragging, minSize: minPercent(groupPx) };
}

interface DesktopLayoutProps {
  project: Project;
  sessions: ReturnType<typeof useCurrentSession>;
  select: ReturnType<typeof useSectionSelect>;
  device: PreviewDevice;
  view: BuilderView;
}

/** Chat on the left, preview (or the site panel) on the right, ≥1024px. Panel size persists per user in localStorage
 * (F6.1.1). */
export function DesktopLayout({ project, sessions, select, device, view }: DesktopLayoutProps) {
  const setChatPercent = useChatWidthStore((state) => state.setPercent);
  // An iframe keeps the pointer to itself: while the divider is dragged, the preview mustn't catch it, or the drag stops
  // as soon as the pointer crosses into a desktop-wide preview.
  const [dragging, setDragging] = useState(false);
  const { group, onLayout, onDragging, minSize } = useSteadyChatWidth(setChatPercent);
  // The builder re-renders on every frame of a width change (the chat's narrowest share follows it): the panels'
  // contents stay as they were.
  const chat = useMemo(
    () => <ChatSlot projectId={project.id} sessions={sessions} select={select} />,
    [project.id, sessions, select],
  );
  const preview = useMemo(
    () => (
      <>
        {/* Kept loaded under the site panel, so switching back is instant. */}
        <BuilderPreviewPanel
          project={project}
          device={device}
          select={select}
          visible={view === 'preview'}
          className={cn('flex min-h-0 flex-1 flex-col', view !== 'preview' && 'hidden')}
        />
        {view === 'manage' && <SitePanel projectId={project.id} />}
        {/* CE1.1: the Code view is the `code` route's own (lazy) module. */}
        {view === 'code' && <Outlet />}
        {/* OS5: the Terminal stays mounted once opened, so what runs in it keeps its screen across views. */}
        {project.terminal === true && (
          <KeptTerminal project={project} visible={view === 'terminal'} />
        )}
      </>
    ),
    [project, device, select, view],
  );
  return (
    <PanelGroup
      ref={group}
      id={GROUP_ID}
      direction="horizontal"
      autoSaveId={LAYOUT_KEY}
      onLayout={onLayout}
      className={cn('min-h-0 flex-1', dragging && '[&_iframe]:pointer-events-none')}
    >
      <Panel
        id="chat"
        order={1}
        defaultSize={DEFAULT_CHAT_PERCENT}
        minSize={minSize}
        maxSize={MAX_CHAT_PERCENT}
        className="flex min-h-0 flex-col"
      >
        {chat}
      </Panel>
      <PanelResizeHandle
        onDragging={(active) => {
          setDragging(active);
          onDragging(active);
        }}
        className="group/handle relative w-px bg-transparent transition-colors duration-300 hover:bg-pebble data-[resize-handle-active]:bg-slate"
      >
        {/* Grabbable over the preview's edge too: the handle's own margin there falls on the iframe, which hides it. */}
        <span aria-hidden className="absolute inset-y-0 -right-1.5 left-0 z-10" />
        <span className="absolute top-1/2 left-1/2 h-10 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pebble opacity-0 transition-[opacity,transform,height] duration-500 ease-spring group-hover/handle:h-14 group-hover/handle:opacity-100 group-data-[resize-handle-active]/handle:h-16 group-data-[resize-handle-active]/handle:bg-slate group-data-[resize-handle-active]/handle:opacity-100" />
      </PanelResizeHandle>
      {/* A card with a rounded top-left corner: its own edge marks where the chat ends. */}
      <Panel
        id="preview"
        order={2}
        className="flex min-h-0 flex-col overflow-hidden rounded-tl-xl border-t border-l border-separator"
      >
        {preview}
      </Panel>
    </PanelGroup>
  );
}
