import type { RedoManyResponse, RevertManyResponse } from '@repo/shared';
import type {
  LogAttachmentDto,
  LogDetailsAnswer,
  LogEntryDto,
  LogPageDto,
  LogSecretAnswer,
  LogTextAttachmentInput,
  OwnerLogMessage,
} from '@repo/shared/mcp';
import { queryOptions } from '@tanstack/react-query';
import { useAuthStore } from '@/features/auth/auth-store';
import { ApiError } from '@/lib/api/errors';
import { apiRequest, refreshAccessToken } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';
import { env } from '@/lib/env';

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

/** YOUR-AI-PLAN YA1.5: the owner's message to their AI, with what it points at and its files. */
export function postLogMessage(projectId: string, message: OwnerLogMessage): Promise<LogEntryDto> {
  return apiRequest(`${base(projectId)}/messages`, { method: 'POST', body: message });
}

/** YA1.6: takes back a message no AI has read yet (409 `ALREADY_READ` when one just did). */
export function withdrawLogMessage(projectId: string, entryId: string): Promise<LogEntryDto> {
  return apiRequest(`${base(projectId)}/messages/${encodeURIComponent(entryId)}/withdraw`, {
    method: 'POST',
  });
}

/** YA1.2: this person's uploads still waiting in their composer (kept across reloads). */
export const draftAttachmentsQuery = (projectId: string) =>
  queryOptions({
    queryKey: [...queryKeys.projectLog(projectId), 'drafts'] as const,
    queryFn: () => apiRequest<LogAttachmentDto[]>(`${base(projectId)}/attachments`),
    staleTime: Infinity,
  });

/** YA1.2: a text file for a message, read in the browser. */
export function addTextAttachment(
  projectId: string,
  file: LogTextAttachmentInput,
): Promise<LogAttachmentDto> {
  return apiRequest(`${base(projectId)}/attachments`, { method: 'POST', body: file });
}

/** One try at sending an image's bytes, with upload progress (fetch has none). */
function putImageOnce(
  url: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.withCredentials = true;
    request.setRequestHeader('Content-Type', file.type);
    const accessToken = useAuthStore.getState().accessToken;
    if (accessToken) request.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    });
    request.addEventListener('load', () =>
      resolve({ status: request.status, body: request.responseText }),
    );
    request.addEventListener('error', () =>
      reject(
        new ApiError({
          status: 0,
          code: 'NETWORK_ERROR',
          message: "We couldn't reach the server. Check your connection and try again.",
        }),
      ),
    );
    request.send(file);
  });
}

/** YA1.2: an image for a message: its bytes as the body, renewed sign-in once as `apiRequest` does. */
export async function addImageAttachment(
  projectId: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<LogAttachmentDto> {
  const url = new URL(
    `${env.VITE_API_BASE_URL}${base(projectId)}/attachments/image?name=${encodeURIComponent(file.name.slice(0, 200))}`,
    window.location.origin,
  ).toString();
  let result = await putImageOnce(url, file, onProgress);
  if (result.status === 401 && (await refreshAccessToken())) {
    result = await putImageOnce(url, file, onProgress);
  }
  if (result.status >= 200 && result.status < 300) {
    onProgress?.(1);
    return JSON.parse(result.body) as LogAttachmentDto;
  }
  let message =
    result.status === 413
      ? 'That image is too large. Try a smaller one.'
      : "We couldn't upload that image. Please try again.";
  try {
    const parsed = JSON.parse(result.body) as { error?: { message?: string }; message?: string };
    message = parsed.error?.message ?? parsed.message ?? message;
  } catch {
    // Not JSON (a proxy's page): keep the plain message.
  }
  throw new ApiError({ status: result.status, code: 'UPLOAD_FAILED', message });
}

/** YA1.2, YA3.5: a draft taken out of the composer, or a sent message's file deleted now. */
export function removeLogAttachment(projectId: string, attachmentId: string): Promise<void> {
  return apiRequest(`${base(projectId)}/attachments/${encodeURIComponent(attachmentId)}`, {
    method: 'DELETE',
  });
}

/** YA1.4, YA3.5: "Add to my images". */
export function saveLogAttachmentToSite(
  projectId: string,
  attachmentId: string,
): Promise<{ assetId: string; url: string }> {
  return apiRequest(
    `${base(projectId)}/attachments/${encodeURIComponent(attachmentId)}/save-to-site`,
    { method: 'POST' },
  );
}

/**
 * YA1.2: an attachment's file. Private, so fetched with the sign-in (the API takes no cookies) rather than linked;
 * null once it expired.
 */
export async function fetchLogAttachment(
  projectId: string,
  attachmentId: string,
  size: 'preview' | 'original' = 'preview',
): Promise<Blob | null> {
  const url = new URL(
    `${env.VITE_API_BASE_URL}${base(projectId)}/attachments/${encodeURIComponent(attachmentId)}/file?size=${size}`,
    window.location.origin,
  );
  const send = () =>
    fetch(url, {
      credentials: 'include',
      headers: { Authorization: `Bearer ${useAuthStore.getState().accessToken ?? ''}` },
    });
  let response = await send();
  if (response.status === 401 && (await refreshAccessToken())) response = await send();
  if (response.status === 410 || response.status === 404) return null;
  if (!response.ok) throw new Error("The file didn't load.");
  return response.blob();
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
