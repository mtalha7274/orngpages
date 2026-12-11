import type { RedoManyResponse, RevertManyResponse } from '@repo/shared';
import type { LogDetailsAnswer, LogEntryDto, LogPageDto, LogSecretAnswer } from '@repo/shared/mcp';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/log`;

/** MCP-FIRST-PLAN MF4.6: the newest 200 entries (live: `project.changed` with `log` refreshes it). */
export const projectLogQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.projectLog(projectId),
    queryFn: () => apiRequest<LogPageDto>(base(projectId)),
  });

export function olderLog(projectId: string, before: string): Promise<LogPageDto> {
  return apiRequest<LogPageDto>(`${base(projectId)}?before=${encodeURIComponent(before)}`);
}

export function postLogMessage(projectId: string, text: string): Promise<LogEntryDto> {
  return apiRequest(`${base(projectId)}/messages`, { method: 'POST', body: { text } });
}

export function answerLogDetails(
  projectId: string,
  entryId: string,
  body: LogDetailsAnswer,
): Promise<LogEntryDto> {
  return apiRequest(`${base(projectId)}/cards/${encodeURIComponent(entryId)}/details`, {
    method: 'POST',
    body,
  });
}

export function answerLogSecret(
  projectId: string,
  entryId: string,
  body: LogSecretAnswer,
): Promise<LogEntryDto> {
  return apiRequest(`${base(projectId)}/cards/${encodeURIComponent(entryId)}/secret`, {
    method: 'POST',
    body,
  });
}

/** MF11.8: a card's Undo: its saved changes, newest first, stopping at the first that can't be undone. */
export function revertMany(projectId: string, versionIds: string[]): Promise<RevertManyResponse> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/code/versions/revert-many`, {
    method: 'POST',
    body: { versionIds },
  });
}

/** A card's Redo: its undone saves back, oldest first, stopping at the first that can't be. */
export function redoMany(projectId: string, versionIds: string[]): Promise<RedoManyResponse> {
  return apiRequest(`/projects/${encodeURIComponent(projectId)}/code/versions/redo-many`, {
    method: 'POST',
    body: { versionIds },
  });
}

/** The whole log as Markdown, through the same signed-in download as Download your data. */
export const logDownloadPath = (projectId: string) => `${base(projectId)}/download`;

/** TEAMS-PLAN TM7: the owner's Undo on a member's publish puts back the version live before it. */
export function undoMemberPublish(projectId: string, deploymentId: string): Promise<void> {
  return apiRequest(
    `/projects/${encodeURIComponent(projectId)}/deployments/${encodeURIComponent(deploymentId)}/undo-member-publish`,
    { method: 'POST' },
  );
}
