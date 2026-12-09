import { useEffect } from 'react';
import { Outlet, useParams } from 'react-router';
import { rememberProject } from '@/features/projects/last-project';

/** Full viewport, no body scroll: chat and preview scroll independently (F6). */
export function BuilderLayout() {
  const { projectId = '' } = useParams();
  useEffect(() => rememberProject(projectId), [projectId]);
  return (
    <main data-layout="builder" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* MULTI-PROJECT M3.5: another site starts from a clean builder (chat, selection, code tabs, preview
          page), never with the previous project's state. */}
      <Outlet key={projectId} />
    </main>
  );
}
