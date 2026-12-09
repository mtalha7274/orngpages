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
  useServerEvent('project.ownership.changed', (event) => {
    if (event.type !== 'project.ownership.changed') return;
    const userId = useAuthStore.getState().user?.id;
    if (event.previousOwnerId === userId) {
      forgetProject(event.projectId);
      const open =
        location.pathname === `/projects/${event.projectId}` ||
        location.pathname.startsWith(`/projects/${event.projectId}/`);
      if (open) setRevokedProject(event.projectId);
      const cancelled = client.cancelQueries({ queryKey: queryKeys.project(event.projectId) });
      const departure = open ? navigate('/projects', { replace: true }) : undefined;
      // Wait until the builder has unmounted so its observers cannot restore the conversations we discard.
      void Promise.resolve(departure).then(async () => {
        await cancelled;
        client.removeQueries({ queryKey: queryKeys.project(event.projectId) });
        const { clearProjectChats } = await import('@/features/agent/chat-registry');
        return clearProjectChats(event.projectId);
      });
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
  return (
    revokedProject !== null &&
    (location.pathname === `/projects/${revokedProject}` ||
      location.pathname.startsWith(`/projects/${revokedProject}/`))
  );
}
