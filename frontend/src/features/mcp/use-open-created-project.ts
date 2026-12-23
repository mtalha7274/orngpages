import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import { SETUP_PATHS } from '@/features/onboarding/setup-paths';
import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';
import { toast } from '@/lib/toast';

/** Where the owner is building, picking or starting a project: a project the AI makes opens there by itself. */
export function opensCreatedProject(pathname: string): boolean {
  return (
    pathname === '/projects' ||
    pathname.startsWith('/projects/') ||
    // The steps after sign-up: the last one's words ask the AI to make the first project. Not while the owner is
    // connecting Supabase: a toast offers to open it.
    pathname === SETUP_PATHS.ai ||
    pathname === SETUP_PATHS.start
  );
}

/**
 * MCP-FIRST-PLAN MF3.8: when the owner's AI makes a project (`create_project`), an open builder or project list moves
 * to it, so its first build shows as it happens. Anywhere else (billing, account) a toast offers to open it.
 */
export function useOpenCreatedProject() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  useServerEvent('mcp.project.created', (event) => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.projects(), exact: true });
    const message = `${event.clientName} made ${event.name}`;
    const open = () => void navigate(`/projects/${event.projectId}`);
    // The handler is the latest render's (useServerEvent), so this is where the owner is now.
    if (opensCreatedProject(pathname)) {
      open();
      toast.success(message);
    } else {
      toast(message, { action: { label: 'Open', onClick: open } });
    }
  });
}
