import type { Project } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { Code2, Globe, Layers, MessageSquare, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router';
import { can } from '@/features/projects/access';
import { Button } from '@/components/ui/button';
import { ChatTools } from '@/features/agent/components/ChatTools';
import { useBuilderChat } from '@/features/auth/hooks';
import type { useCurrentSession } from '@/features/agent/use-sessions';
import { useProjectLive } from '@/features/agent/live-store';
import { codePreviewQuery } from '@/features/code/api';
import { PreviewAddressBar } from '@/features/preview/PreviewAddressBar';
import { useVisualViewportHeight } from '@/hooks/use-visual-viewport-height';
import { cn } from '@/lib/utils';
import { BuilderPreviewPanel } from './BuilderPreviewPanel';
import { SitePanel } from './SitePanel';
import type { useSectionSelect } from './use-section-select';
import { useTabHash } from './use-tab-hash';
import { useUndo } from './use-undo';
import { LensSwitcher } from './LensSwitcher';
import type { BuilderView } from './ViewToggle';
import { ChatSlot, useChatTabs } from './ChatOffPanel';
import { KeptTerminal } from '@/features/terminal/KeptTerminal';

type MobileTab = 'chat' | 'preview' | 'code' | 'manage';
const TABS: { value: MobileTab; label: string; hint: string; Icon: typeof Globe }[] = [
  { value: 'chat', label: 'Chat', hint: 'Chat', Icon: MessageSquare },
  { value: 'preview', label: 'Preview', hint: 'Preview', Icon: Globe },
  // CODE-EXPORT-PLAN CE1.8: the Code view, a route like More (its own lazy chunk).
  { value: 'code', label: 'Code', hint: 'Code', Icon: Code2 },
  { value: 'manage', label: 'More', hint: 'More: domain, settings and Cloud', Icon: Layers },
];

/** MF11.9: with the AI chat off, the first tab holds the changes timeline: what the owner's own AI did. */
const CHANGES_TAB = {
  value: 'chat' as const,
  label: 'Your AI',
  hint: 'Your AI',
  Icon: MessageSquare,
};

interface MobileLayoutProps {
  project: Project;
  sessions: ReturnType<typeof useCurrentSession>;
  select: ReturnType<typeof useSectionSelect>;
  view: BuilderView;
}

/** Chat | Preview | Code | More tabs under a condensed top bar, <768px (F6.3, CE1.8). */
export function MobileLayout({ project, sessions, select, view }: MobileLayoutProps) {
  const navigate = useNavigate();
  // With the "Your AI" and "AI chat" tabs, the chat's tools sit under the tabs instead.
  const chatTabs = useChatTabs();
  const [hashTab, setHashTab] = useTabHash();
  // OS5: phones have no Terminal tab; its address shows it where the Code tab's content goes.
  const tab: MobileTab =
    view === 'manage' || view === 'code' ? view : view === 'terminal' ? 'code' : hashTab;
  const setTab = (next: MobileTab) => {
    if (next === 'manage') {
      void navigate(`/projects/${project.id}/settings`);
    } else if (next === 'code') {
      void navigate(`/projects/${project.id}/code`);
    } else if (view === 'manage' || view === 'code' || view === 'terminal') {
      void navigate({
        pathname: `/projects/${project.id}`,
        hash: next === 'preview' ? '#preview' : '',
      });
    } else {
      setHashTab(next);
    }
  };
  const page = useQuery(codePreviewQuery(project.id));
  const viewportHeight = useVisualViewportHeight();
  const [pulse, setPulse] = useState(false);

  // Adjusting state during render (rather than in an effect) on a prop/derived-value change is the pattern React
  // itself recommends for "reset/update state when X changes" (react.dev/learn/you-might-not-need-an-effect).
  const [seenVersion, setSeenVersion] = useState(page.data?.contentVersion);
  if (page.data?.contentVersion !== undefined && page.data.contentVersion !== seenVersion) {
    setSeenVersion(page.data.contentVersion);
    if (tab !== 'preview') {
      setPulse(true);
    }
  }
  const [seenTab, setSeenTab] = useState(tab);
  if (tab !== seenTab) {
    setSeenTab(tab);
    if (tab === 'preview') {
      setPulse(false);
    }
  }

  // A step's "Show" (A9.3) brings the preview forward.
  const live = useProjectLive(project.id);
  const [seenShow, setSeenShow] = useState(live.showNonce);
  if (live.showNonce !== seenShow) {
    setSeenShow(live.showNonce);
    setTab('preview');
  }

  // "Ask AI" on a selected element: the chip is in the composer, so switch to the chat to type.
  useEffect(() => {
    if (select.focusNonce > 0) {
      setTab('chat');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [select.focusNonce]);

  // CE9.2: no Code tab when the server has the Code view turned off. MF11.9: with the AI chat off, the first tab is
  // the changes timeline.
  const builderChat = useBuilderChat();
  const shown =
    project.codeView === false || !can(project, 'code')
      ? TABS.filter((entry) => entry.value !== 'code')
      : TABS;
  const tabs = builderChat
    ? shown
    : shown.map((entry) => (entry.value === 'chat' ? CHANGES_TAB : entry));

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      style={viewportHeight ? { height: viewportHeight } : undefined}
    >
      {/* One slim bar: Chat | Preview | Code | More on the left, the credits and chat history on the right, all as
       * tall as the credits pill. */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-separator px-3 py-1.5">
        {/* The same lens switcher as the desktop's views, with Chat first. */}
        <LensSwitcher
          tabs
          label="Builder"
          value={tab}
          onSelect={setTab}
          items={tabs.map(({ value, label, hint, Icon }) => ({
            value,
            label,
            hint,
            Icon,
            marker:
              value === 'preview' && pulse ? (
                <span
                  aria-hidden
                  className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-signature-light ring-2 ring-background motion-safe:animate-pulse"
                />
              ) : undefined,
          }))}
        />
        <div className="flex shrink-0 items-center gap-0.5">
          <UndoButton projectId={project.id} />
          {!chatTabs && <ChatTools sessions={sessions} />}
        </div>
      </div>

      {/* A flex column too: without it the chat grows to its full length, so it can't scroll (it looked frozen). */}
      <div className={cn('flex min-h-0 flex-1 flex-col', tab !== 'chat' && 'hidden')}>
        <ChatSlot projectId={project.id} sessions={sessions} select={select} />
      </div>
      {/* Fluid, not a scaled device frame: the app's own viewport is already phone-width (F8.4.3). */}
      <BuilderPreviewPanel
        project={project}
        device="desktop"
        toolbarBelow
        select={select}
        visible={tab === 'preview'}
        className={cn('flex min-h-0 flex-1 flex-col', tab !== 'preview' && 'hidden')}
        toolbarExtra={
          (page.data?.manifest.pages.length ?? 0) > 1 && (
            <PreviewAddressBar
              compact
              projectId={project.id}
              path={select.pagePath}
              onNavigate={(path) => select.sendToPreview('preview:navigate', { path })}
              onReload={() => select.sendToPreview('preview:history', { action: 'reload' })}
            />
          )
        }
      />
      {tab === 'manage' && <SitePanel projectId={project.id} />}
      {tab === 'code' && view !== 'terminal' && <Outlet />}
      {/* OS5: the Terminal stays mounted once opened, so what runs in it keeps its screen across tabs. */}
      {project.terminal === true && (
        <KeptTerminal project={project} visible={view === 'terminal'} />
      )}
    </div>
  );
}

/** Phones: Undo beside the chat's tools (the top bar keeps Share, Publish and Notifications). */
function UndoButton({ projectId }: { projectId: string }) {
  const { canUndo, pending, summary, runUndo } = useUndo(projectId);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7"
      aria-label={summary ? `Undo: ${summary}` : 'Undo'}
      title={summary ?? 'Nothing to undo yet'}
      disabled={!canUndo || pending}
      onClick={() => void runUndo()}
    >
      <Undo2 aria-hidden />
    </Button>
  );
}
