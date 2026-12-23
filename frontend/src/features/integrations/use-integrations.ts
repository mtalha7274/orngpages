import type { GitHubProjectDto, Project } from '@repo/shared';
import type { ProjectChatbot } from '@repo/shared/assistant';
import type { ProjectBackendState } from '@repo/shared/backend';
import { useQuery } from '@tanstack/react-query';
import { backendQuery } from '@/features/backend/api';
import { useHasBackendPage } from '@/features/backend/use-backend-page';
import { chatbotQuery } from '@/features/chatbot/api';
import { githubStateQuery } from '@/features/github/api';
import { can } from '@/features/projects/access';

type Who = Pick<Project, 'id' | 'access'>;

/** EXTERNAL-BACKEND-PLAN EB6.17: the Integrations tab is the owner's; someone the project is shared with has it when
 * the project is on a Supabase, whose state they may see. */
export function useHasIntegrations(project: Who): boolean {
  const hasSupabase = useHasBackendPage(project.id);
  return can(project, 'owner') || hasSupabase;
}

/**
 * What the project's Integrations hold for whoever is looking: Supabase where one is connected or the owner may
 * connect it; GitHub and the chatbot, the owner's, where the server has them. Undefined: not here, or not known yet
 * (`loading`).
 */
export function useIntegrations(project: Who): {
  supabase: ProjectBackendState | undefined;
  github: GitHubProjectDto | undefined;
  chatbot: ProjectChatbot | undefined;
  loading: boolean;
  failed: boolean;
  retry: () => void;
} {
  const owner = can(project, 'owner');
  const backend = useQuery(backendQuery(project.id));
  const github = useQuery({ ...githubStateQuery(project.id), enabled: owner });
  const chatbot = useQuery({ ...chatbotQuery(project.id), enabled: owner });
  const hasSupabase = useHasBackendPage(project.id);
  const asked = owner ? [backend, github, chatbot] : [backend];
  return {
    supabase: hasSupabase ? backend.data : undefined,
    github: owner && github.data?.available ? github.data : undefined,
    chatbot:
      owner && (chatbot.data?.available || chatbot.data?.connected) ? chatbot.data : undefined,
    loading: asked.some((query) => query.isPending),
    failed: asked.some((query) => query.isError && !query.data),
    retry: () => {
      for (const query of asked) if (query.isError) void query.refetch();
    },
  };
}
