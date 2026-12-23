/** Where a project's integrations live: the list, and each one's own page. */
export type IntegrationId = 'supabase' | 'github' | 'chatbot';

export const integrationsPath = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}/integrations`;

export const integrationPath = (projectId: string, id: IntegrationId) =>
  `${integrationsPath(projectId)}/${id}`;
