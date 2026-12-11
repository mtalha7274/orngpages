import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { useAuthStore } from '@/features/auth/auth-store';
import { useServerEvent } from '@/lib/events/use-server-event';
import { queryKeys } from '@/lib/api/query-keys';
import { forgetProject } from './last-project';
import { toast } from '@/lib/toast';

export function useOwnershipSync() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [revokedProject, setRevokedProject] = useState<string | null>(null);
  /** The project is no longer this person's to open: leave it if it's open, and drop what the tab kept of it. */
  const leave = (projectId: string) => {
    forgetProject(projectId);
    const open =
      location.pathname === `/projects/${projectId}` ||
      location.pathname.startsWith(`/projects/${projectId}/`);
    if (open) setRevokedProject(projectId);
    const cancelled = client.cancelQueries({ queryKey: queryKeys.project(projectId) });
    const departure = open ? navigate('/projects', { replace: true }) : undefined;
    // Wait until the builder has unmounted so its observers cannot restore the conversations we discard.
    void Promise.resolve(departure).then(async () => {
      await cancelled;
      client.removeQueries({ queryKey: queryKeys.project(projectId) });
      const { clearProjectChats } = await import('@/features/agent/chat-registry');
      return clearProjectChats(projectId);
    });
  };
  useServerEvent('project.ownership.changed', (event) => {
    if (event.type !== 'project.ownership.changed') return;
    const userId = useAuthStore.getState().user?.id;
    if (event.previousOwnerId === userId) {
      leave(event.projectId);
      toast('Project ownership transferred');
    }
    if (event.ownerId === userId) {
      setRevokedProject((previous) => (previous === event.projectId ? null : previous));
      void client.invalidateQueries({ queryKey: queryKeys.project(event.projectId) });
    }
    void client.invalidateQueries({ queryKey: queryKeys.subscription() });
    void client.invalidateQueries({ queryKey: queryKeys.projects(), exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.projectOverview() });
    void client.invalidateQueries({ queryKey: queryKeys.notifications() });
  });
  // TEAMS-PLAN TM1.4: the owner removed or paused this person, or changed what they may do.
  useServerEvent('project.access', (event) => {
    if (event.type !== 'project.access') return;
    if (event.change === 'removed') {
      leave(event.projectId);
      toast('A project is no longer shared with you');
    } else {
      void client.invalidateQueries({ queryKey: queryKeys.project(event.projectId) });
    }
    void client.invalidateQueries({ queryKey: queryKeys.projects(), exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.projectOverview() });
  });
  return (
    revokedProject !== null &&
    (location.pathname === `/projects/${revokedProject}` ||
      location.pathname.startsWith(`/projects/${revokedProject}/`))
  );
}
