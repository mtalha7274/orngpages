import {
  type ChatbotConnectFinish,
  ChatbotConnectFinishSchema,
  ChatbotConnectResultSchema,
  ChatbotConnectStartSchema,
  ProjectChatbotSchema,
  type UpdateProjectChatbot,
} from '@repo/shared/assistant';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

/**
 * ORNGBOT-CONNECT-PLAN OC2.4: a project's Integrations → chatbot page (`/projects/:id/integrations/chatbot`). The owner connects their OrngBot
 * account by signing in there ("Connect with OrngBot"); the bot itself is managed in OrngBot.
 */
const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/chatbot`;

export const chatbotKey = (projectId: string) =>
  [...queryKeys.project(projectId), 'chatbot'] as const;

export function chatbotQuery(projectId: string) {
  return queryOptions({
    queryKey: chatbotKey(projectId),
    queryFn: ({ signal }) => apiRequest(path(projectId), { schema: ProjectChatbotSchema, signal }),
    // While the site's pages are on their way to the bot (a few seconds after a publish, a pick or a switch), the tab
    // checks again until they're in its memory.
    refetchInterval: (query) => (query.state.data?.learning ? 2_000 : false),
  });
}

export function updateChatbot(projectId: string, patch: UpdateProjectChatbot) {
  return apiRequest(path(projectId), {
    method: 'PATCH',
    body: patch,
    schema: ProjectChatbotSchema,
  });
}

/** OC2.2: where OrngBot's approval page is; the browser goes there and comes back to `/connect/chatbot/callback`. */
export function startChatbotConnect(projectId: string) {
  return apiRequest(`${path(projectId)}/connect`, {
    method: 'POST',
    schema: ChatbotConnectStartSchema,
  });
}

/** OC2.3: the bot this project uses; null makes a new one for the business. */
export function pickChatbotBot(projectId: string, botId: string | null) {
  return apiRequest(`${path(projectId)}/bot`, {
    method: 'POST',
    body: { botId },
    schema: ProjectChatbotSchema,
    timeoutMs: 60_000,
  });
}

export function disconnectChatbot(projectId: string) {
  return apiRequest(`${path(projectId)}/disconnect`, { method: 'POST' });
}

/** OC2.2: hands back what OrngBot sent to the callback page. */
export function finishChatbotConnect(input: ChatbotConnectFinish) {
  return apiRequest('/orngbot/connect/callback', {
    method: 'POST',
    body: ChatbotConnectFinishSchema.parse(input),
    schema: ChatbotConnectResultSchema,
    timeoutMs: 60_000,
  });
}
