import {
  ActiveRunsResponseSchema,
  type ActiveRunsResponse,
  type AgentSession,
  AgentSessionListSchema,
  AgentSessionSchema,
  type ChangeSet,
  ChangeSetSchema,
  type AgentUIMessage,
  type DetailsSubmission,
  type MessagesPage,
  type SaveDetailsResponse,
  MessagesPageSchema,
  type SubmitMessageRequest,
  type SubmitMessageResponse,
  SubmitMessageResponseSchema,
  type TextFileDto,
} from '@repo/shared/agent';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';

export const CHAT_HISTORY_PAGE_SIZE = 30;

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
const session = (projectId: string, sessionId: string) =>
  `${base(projectId)}/sessions/${encodeURIComponent(sessionId)}`;
const run = (projectId: string, runId: string) =>
  `${base(projectId)}/runs/${encodeURIComponent(runId)}`;

// ── Chats ────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listSessions(
  projectId: string,
  signal?: AbortSignal,
): Promise<AgentSession[]> {
  const result = await apiRequest(`${base(projectId)}/sessions?status=all`, {
    schema: AgentSessionListSchema,
    alwaysValidate: true,
    signal,
  });
  return result.items;
}

export function sessionsQuery(projectId: string) {
  return queryOptions({
    queryKey: queryKeys.sessions(projectId),
    queryFn: ({ signal }) => listSessions(projectId, signal),
  });
}

export function createSession(projectId: string): Promise<AgentSession> {
  return apiRequest(`${base(projectId)}/sessions`, {
    method: 'POST',
    body: {},
    schema: AgentSessionSchema,
    alwaysValidate: true,
  });
}

export function updateSession(
  projectId: string,
  sessionId: string,
  patch: { title?: string; archived?: boolean },
): Promise<AgentSession> {
  return apiRequest(session(projectId, sessionId), {
    method: 'PATCH',
    body: patch,
    schema: AgentSessionSchema,
    alwaysValidate: true,
  });
}

// ── Messages ─────────────────────────────────────────────────────────────────────────────────────────────────

export async function getMessages(
  projectId: string,
  sessionId: string,
  before: string | null,
  signal?: AbortSignal,
): Promise<MessagesPage> {
  const params = new URLSearchParams({ limit: String(CHAT_HISTORY_PAGE_SIZE) });
  if (before) {
    params.set('before', before);
  }
  const page = await apiRequest(`${session(projectId, sessionId)}/messages?${params.toString()}`, {
    schema: MessagesPageSchema,
    alwaysValidate: true,
    signal,
  });
  return { items: page.items as unknown as AgentUIMessage[], nextCursor: page.nextCursor };
}

export function sessionMessagesQuery(projectId: string, sessionId: string) {
  return infiniteQueryOptions({
    queryKey: queryKeys.sessionMessages(projectId, sessionId),
    queryFn: ({ pageParam, signal }) => getMessages(projectId, sessionId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // The live `Chat` owns the conversation once it exists; history is only (re)read on demand.
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function submitMessage(
  projectId: string,
  sessionId: string,
  request: SubmitMessageRequest,
): Promise<SubmitMessageResponse> {
  return apiRequest(`${session(projectId, sessionId)}/messages`, {
    method: 'POST',
    body: request,
    schema: SubmitMessageResponseSchema,
    alwaysValidate: true,
  });
}

/** CHAT-ATTACHMENTS-PLAN FA4.2: a file attached to a message, with its text (the message list carries only chips). */
export function getTextFile(
  projectId: string,
  sessionId: string,
  messageId: string,
  fileId: string,
  signal?: AbortSignal,
): Promise<TextFileDto> {
  return apiRequest(
    `${session(projectId, sessionId)}/messages/${encodeURIComponent(messageId)}/files/${encodeURIComponent(fileId)}`,
    { signal },
  );
}

/** Outside the chat's own keys on purpose: a just-sent file is seeded here with the text the browser already holds
 * (the server may renumber its id, so it must not be refetched by the old one when the chat is invalidated). */
export function textFileKey(
  projectId: string,
  sessionId: string,
  messageId: string,
  fileId: string,
) {
  return ['chat-file', projectId, sessionId, messageId, fileId] as const;
}

export function textFileQuery(
  projectId: string,
  sessionId: string,
  messageId: string,
  fileId: string,
) {
  return queryOptions({
    queryKey: textFileKey(projectId, sessionId, messageId, fileId),
    queryFn: ({ signal }) => getTextFile(projectId, sessionId, messageId, fileId, signal),
    // A sent file never changes.
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** APP-INTENT-PLAN AD10: a details form saved (no AI call); business details go straight to the settings. */
export function saveDetails(
  projectId: string,
  submission: DetailsSubmission,
): Promise<SaveDetailsResponse> {
  return apiRequest(`${base(projectId)}/details`, { method: 'POST', body: submission });
}

export function skipDetails(projectId: string, sessionId: string, formId: string): Promise<void> {
  return apiRequest(`${session(projectId, sessionId)}/details/${encodeURIComponent(formId)}/skip`, {
    method: 'POST',
  });
}

// ── Runs ─────────────────────────────────────────────────────────────────────────────────────────────────────

export function abortRun(projectId: string, runId: string): Promise<void> {
  return apiRequest(`${run(projectId, runId)}/abort`, { method: 'POST' });
}

export function cancelQueuedRun(projectId: string, runId: string): Promise<void> {
  return apiRequest(run(projectId, runId), { method: 'DELETE' });
}

export function answerApproval(
  projectId: string,
  runId: string,
  toolCallId: string,
  approved: boolean,
): Promise<SubmitMessageResponse> {
  return apiRequest(`${run(projectId, runId)}/approvals`, {
    method: 'POST',
    body: { toolCallId, approved },
    schema: SubmitMessageResponseSchema,
    alwaysValidate: true,
  });
}

export function getActiveRuns(projectId: string): Promise<ActiveRunsResponse> {
  return apiRequest(`${base(projectId)}/runs/active`, {
    schema: ActiveRunsResponseSchema,
    alwaysValidate: true,
  });
}

// ── Undo / redo (F7.3.4) ─────────────────────────────────────────────────────────────────────────────────────

/** Undo (CODE-SITE-PLAN C2.3): `changeSetId` is the code version a change produced. */
export async function revertChangeSet(projectId: string, changeSetId: string): Promise<void> {
  await apiRequest(`${base(projectId)}/code/versions/${encodeURIComponent(changeSetId)}/revert`, {
    method: 'POST',
  });
}

export async function redoChangeSet(projectId: string, changeSetId: string): Promise<void> {
  await apiRequest(`${base(projectId)}/code/versions/${encodeURIComponent(changeSetId)}/redo`, {
    method: 'POST',
  });
}

export type { ChangeSet };
export { ChangeSetSchema };
