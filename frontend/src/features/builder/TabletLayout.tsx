import type { Project } from '@repo/shared';
import { Outlet } from 'react-router';
import type { useCurrentSession } from '@/features/agent/use-sessions';
import type { PreviewDevice } from '@/features/preview/preview-types';
import { cn } from '@/lib/utils';
import { BuilderPreviewPanel } from './BuilderPreviewPanel';
import { TABLET_CHAT_PX } from './chat-width-store';
import { SitePanel } from './SitePanel';
import type { useSectionSelect } from './use-section-select';
import type { BuilderView } from './ViewToggle';
import { ChatSlot } from './ChatOffPanel';

interface TabletLayoutProps {
  project: Project;
  sessions: ReturnType<typeof useCurrentSession>;
  select: ReturnType<typeof useSectionSelect>;
  device: PreviewDevice;
  view: BuilderView;
}

/** Chat fixed at 360px on the left (F6.4.1; the top bar's chat side matches it). Device size and the view are chosen from the top bar. */
export function TabletLayout({ project, sessions, select, device, view }: TabletLayoutProps) {
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 shrink-0 flex-col" style={{ width: TABLET_CHAT_PX }}>
        <ChatSlot projectId={project.id} sessions={sessions} select={select} />
      </div>
      {/* A card with a rounded top-left corner, as on desktop. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-tl-xl border-t border-l border-separator">
        <BuilderPreviewPanel
          project={project}
          device={device}
          select={select}
          visible={view === 'preview'}
          className={cn('flex min-h-0 flex-1 flex-col', view !== 'preview' && 'hidden')}
        />
        {view === 'manage' && <SitePanel projectId={project.id} />}
        {/* CE1.1: the Code view is the `code` route's own (lazy) module; OS5's Terminal the `terminal` route's. */}
        {(view === 'code' || view === 'terminal') && <Outlet />}
      </div>
    </div>
  );
}
