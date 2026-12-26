import { takeOverProject } from '@/features/mcp/api';
import { useModelTierStore } from './model-tier';
import { toast } from 'sonner';
import { Chat, useChat } from '@ai-sdk/react';
import type {
  ChatAttachment,
  AgentUIMessage,
  DetailsAnswer,
  SectionRef,
  SubmitMessageRequest,
  TextFileUpload,
} from '@repo/shared/agent';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { idempotencyKey } from '@/lib/api/idempotency';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { useServerEvent } from '@/lib/events/use-server-event';
import {
  abortRun,
  answerApproval,
  cancelQueuedRun,
  getMessages,
  sessionMessagesQuery,
  submitMessage,
  textFileKey,
  textFileQuery,
} from './api';
import {
  getRegisteredChat,
  registerChat,
  type RegisteredChat,
  subscribeToRegistry,
  updateMessages,
  withStatus,
} from './chat-registry';
import { useLiveStore } from './live-store';
import { toMeta } from './text-files';
import { AgentChatTransport } from './transport';
import { sendInputOf, unansweredMessage, unsentMessages, withServerMessages } from './unsent';

export interface SendInput {
  text: string;
  attachments?: ChatAttachment[];
  sectionRefs?: SectionRef[];
  optionId?: string;
  /** APP-INTENT-PLAN AD10: a saved details form's answers, for the AI as data. */
  details?: DetailsAnswer;
  /** CHAT-ATTACHMENTS-PLAN FA1.5: text files read in the browser. */
  textFiles?: TextFileUpload[];
}

const ACTIVE = new Set(['submitted', 'streaming']);

function mergeById(older: AgentUIMessage[], current: AgentUIMessage[]): AgentUIMessage[] {
  const known = new Set(current.map((message) => message.id));
  return [...older.filter((message) => !known.has(message.id)), ...current];
}

/** While a reply is streaming, a new message goes just above it: the stream keeps writing into the last
 * message, so nothing may be appended after it until it's done. */
function insertMessage(
  chat: RegisteredChat['chat'],
  message: AgentUIMessage,
  streaming: boolean,
): void {
  updateMessages(chat, (messages) => {
    const list = messages.filter((existing) => existing.id !== message.id);
    const last = list.at(-1);
    return streaming && last?.role === 'assistant'
      ? [...list.slice(0, -1), message, last]
      : [...list, message];
  });
}

function setMessageStatus(
  chat: RegisteredChat['chat'],
  messageId: string,
  status: NonNullable<AgentUIMessage['metadata']>['status'],
  runId?: string | null,
): void {
  updateMessages(chat, (messages) =>
    messages.map((message) =>
      message.id === messageId ? withStatus(message, status, runId) : message,
    ),
  );
}

function markApproval(
  chat: RegisteredChat['chat'],
  runId: string,
  toolCallId: string,
  /** `null`: not answered after all. */
  approved: boolean | null,
) {
  updateMessages(chat, (messages) =>
    messages.map((message) => {
      if (message.id !== runId) {
        return message;
      }
      const parts = [...message.parts];
      const index = parts.findIndex(
        (part) => part.type === 'data-approval' && part.data.toolCallId === toolCallId,
      );
      const part = parts[index];
      if (part?.type === 'data-approval') {
        parts[index] = {
          ...part,
          data: {
            ...part.data,
            answer: approved === null ? null : approved ? 'approved' : 'declined',
          },
        };
      }
      return { ...message, parts };
    }),
  );
}

/**
 * One chat's conversation (A8.1.3): the AI SDK `Chat` for this session, seeded from history and following the
 * session's live run. Sending never blocks: a message into a busy chat is steered into the running work, a
 * message while another chat is running waits in the project's queue.
 */
export function useAgentChat(projectId: string, sessionId: string) {
  const queryClient = useQueryClient();
  const history = useInfiniteQuery(sessionMessagesQuery(projectId, sessionId));
  const registered = useSyncExternalStore(subscribeToRegistry, () => getRegisteredChat(sessionId));

  // Create the `Chat` once the first page of history is in, then pick up any run already going (a reload, a
  // second tab, a queued message from earlier).
  const firstPage = history.data?.pages[0];
  useEffect(() => {
    if (!firstPage || getRegisteredChat(sessionId)) {
      return;
    }
    const created = registerChat(projectId, sessionId, firstPage.items, queryClient);
    void created.chat.resumeStream();
  }, [projectId, sessionId, firstPage, queryClient]);

  // `useChat` needs a chat from the first render: a placeholder until the real one exists.
  const placeholder = useMemo(
    () => registerPlaceholder(projectId, sessionId),
    [projectId, sessionId],
  );
  const active = registered ?? placeholder;
  const { messages, status, error, clearError } = useChat({ chat: active.chat });

  useEffect(() => {
    if (!registered) {
      return;
    }
    if (ACTIVE.has(status)) {
      const working = useLiveStore.getState().byProject[projectId]?.working[sessionId];
      if (working === undefined) {
        useLiveStore.getState().setWorking(projectId, sessionId, null);
      }
    }
  }, [status, registered, projectId, sessionId]);

  /** Re-reads the persisted chat (keeping any older pages already loaded) when nothing is streaming. */
  const refresh = useCallback(async () => {
    const current = getRegisteredChat(sessionId);
    if (!current || ACTIVE.has(current.chat.status)) {
      return;
    }
    const page = await getMessages(projectId, sessionId, null);
    for (const item of page.items) {
      unsentMessages.sent(item.id);
    }
    updateMessages(current.chat, (loaded) => withServerMessages(loaded, page.items));
  }, [projectId, sessionId]);

  // Runs started elsewhere (another tab, a queued message coming up, an approval) and runs finishing.
  useServerEvent('agent.run.updated', (event) => {
    if (event.sessionId !== sessionId || !registered) {
      return;
    }
    if (event.status === 'RUNNING' || event.status === 'QUEUED') {
      if (!ACTIVE.has(registered.chat.status)) {
        void refresh().then(() => registered.chat.resumeStream());
      }
      return;
    }
    if (!ACTIVE.has(registered.chat.status)) {
      void refresh();
    }
  });

  /** Submits a message that's already in the conversation, and follows the run it starts. */
  const deliver = useCallback(
    async (request: SubmitMessageRequest) => {
      if (!registered) {
        return;
      }
      const { chat, transport } = registered;
      const { id } = request.message;
      unsentMessages.keep(request);
      try {
        const response = await submitMessage(projectId, sessionId, request);
        unsentMessages.sent(id);
        const messageStatus =
          response.disposition === 'steered'
            ? 'steered'
            : response.disposition === 'queued'
              ? 'queued'
              : 'complete';
        setMessageStatus(chat, id, messageStatus, response.runId);
        if (response.disposition !== 'steered' && !ACTIVE.has(chat.status)) {
          transport.followRun(response.runId);
          await chat.resumeStream();
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.sessions(projectId) });
      } catch (sendError) {
        setMessageStatus(chat, id, 'failed');
        // MCP-SERVER-PLAN 6.3 (MC0.3): an outside AI tool holds the project; the owner can take it back.
        if (isApiError(sendError) && sendError.code === 'MCP_EDITING') {
          toast(sendError.message, {
            action: {
              label: 'Take over',
              onClick: () => {
                void takeOverProject(projectId).then(() =>
                  toast('The project is yours again. Send your message again.'),
                );
              },
            },
          });
        }
        if (isApiError(sendError) && sendError.code === 'AI_BUDGET_EXCEEDED') {
          const resetAt = (sendError.details as { resetAt?: string } | undefined)?.resetAt;
          useLiveStore
            .getState()
            .setBudgetExceeded(
              projectId,
              resetAt
                ? new Date(resetAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                : 'tomorrow',
            );
        }
        throw sendError;
      }
    },
    [registered, projectId, sessionId, queryClient],
  );

  const send = useCallback(
    async ({
      text,
      attachments = [],
      sectionRefs = [],
      optionId,
      details,
      textFiles = [],
    }: SendInput) => {
      if (!registered) {
        return;
      }
      const { chat } = registered;
      const id = crypto.randomUUID();
      const fileMeta = toMeta(textFiles);
      // The viewer opens a just-sent file from here, before (and without) asking the server for it (FA4.2).
      for (const [index, file] of textFiles.entries()) {
        queryClient.setQueryData(textFileKey(projectId, sessionId, id, file.id), {
          ...fileMeta[index]!,
          text: file.text,
        });
      }
      const message: AgentUIMessage = {
        id,
        role: 'user',
        parts: [
          { type: 'text', text },
          ...attachments.map((attachment) => ({
            type: 'file' as const,
            url: attachment.url,
            mediaType: attachment.mimeType,
            filename: attachment.name,
          })),
        ],
        metadata: {
          createdAt: new Date().toISOString(),
          runId: null,
          // Into a busy chat it waits above the message box until the AI takes it in (or it starts the next run).
          status: ACTIVE.has(chat.status) ? 'steered' : 'complete',
          sectionRefs,
          attachmentAssetIds: attachments.map((attachment) => attachment.id),
          textFiles: fileMeta,
          optionId: optionId ?? null,
          ...(details ? { details } : {}),
        },
      };
      insertMessage(chat, message, ACTIVE.has(chat.status));
      clearError();

      await deliver({
        message: {
          id,
          text,
          sectionRefs,
          attachmentAssetIds: attachments.map((attachment) => attachment.id),
          textFiles,
          optionId: optionId ?? null,
          ...(details ? { details } : {}),
          files: attachments.map((attachment) => ({
            url: attachment.url,
            mediaType: attachment.mimeType,
            filename: attachment.name,
          })),
        },
        idempotencyKey: idempotencyKey(),
        clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        // AI-SETTINGS-PLAN AM2: the model picked in the chat.
        tier: useModelTierStore.getState().tier,
      });
    },
    [registered, projectId, sessionId, clearError, queryClient, deliver],
  );

  /** "Send again" on a message that didn't go through: the same request, so the server never runs it twice. */
  const resend = useCallback(
    async (messageId: string) => {
      const request = unsentMessages.get(messageId);
      const message = registered?.chat.messages.find((entry) => entry.id === messageId);
      if (!registered || !request || message?.metadata?.status !== 'failed') {
        return;
      }
      const { chat } = registered;
      const streaming = ACTIVE.has(chat.status);
      // It goes to the end, like any new message: a reply is written into the last message when that one is the AI's.
      const again = withStatus(message, streaming ? 'steered' : 'complete');
      const metadata = { ...again.metadata!, createdAt: new Date().toISOString() };
      insertMessage(chat, { ...again, metadata }, streaming);
      clearError();
      await deliver(request);
      // The first try had arrived after all and its run is long over: show what it did.
      if (!streaming && unansweredMessage(chat.messages)) {
        await refresh();
      }
    },
    [registered, clearError, deliver, refresh],
  );

  /**
   * "Try again" after a reply broke off. The message itself usually arrived, so first the chat is read again and its
   * run followed if it's still going; only a message nothing answers is sent again, with everything it had.
   */
  const retry = useCallback(async () => {
    if (!registered) {
      return;
    }
    const { chat } = registered;
    const last = chat.messages.findLast((message) => message.role === 'user');
    clearError();
    if (last?.metadata?.status === 'failed') {
      await resend(last.id);
      return;
    }
    await refresh();
    const read = () => unansweredMessage(chat.messages);
    if (read()) {
      await chat.resumeStream();
    }
    const message = chat.status === 'error' ? null : read();
    if (message) {
      const readFile = (fileId: string) =>
        queryClient.fetchQuery(textFileQuery(projectId, sessionId, message.id, fileId));
      await send(await sendInputOf(message, readFile));
    }
  }, [registered, clearError, resend, refresh, send, queryClient, projectId, sessionId]);

  const stop = useCallback(async () => {
    const runId = registered?.transport.currentRunId;
    if (runId) {
      await abortRun(projectId, runId).catch(() => undefined);
    }
  }, [registered, projectId]);

  const approve = useCallback(
    async (runId: string, toolCallId: string, approved: boolean) => {
      if (!registered) {
        return;
      }
      const { chat, transport } = registered;
      markApproval(chat, runId, toolCallId, approved);
      const response = await answerApproval(projectId, runId, toolCallId, approved).catch(
        (answerError: unknown) => {
          markApproval(chat, runId, toolCallId, null);
          if (isApiError(answerError) && answerError.code === 'NO_PENDING_APPROVAL') {
            return null;
          }
          throw answerError;
        },
      );
      if (!response) {
        // Answered already: here with the reply lost on the way, or in another tab. Show that answer and its work.
        await refresh();
        if (!ACTIVE.has(chat.status)) {
          await chat.resumeStream();
        }
        return;
      }
      if (!ACTIVE.has(chat.status)) {
        transport.followRun(response.runId);
        await chat.resumeStream();
      }
    },
    [registered, projectId, refresh],
  );

  const cancelQueued = useCallback(
    async (messageId: string, runId: string) => {
      await cancelQueuedRun(projectId, runId);
      if (registered) {
        setMessageStatus(registered.chat, messageId, 'cancelled');
      }
    },
    [registered, projectId],
  );

  const loadOlder = useCallback(async () => {
    const result = await history.fetchNextPage();
    const pages = result.data?.pages ?? [];
    const older = pages
      .slice(1)
      .toReversed()
      .flatMap((page) => page.items);
    if (registered) {
      updateMessages(registered.chat, (loaded) => mergeById(older, loaded));
    }
  }, [history, registered]);

  // A message added while the AI works isn't in the conversation yet: it waits above the message box, and joins the
  // reply where the AI takes it in (`data-steer`). Taken-in ones show there, so their own rows are left out.
  const busy = ACTIVE.has(status);
  const { visible, waiting } = useMemo(() => splitWaiting(messages, busy), [messages, busy]);

  return {
    messages: visible,
    waiting,
    status,
    error,
    clearError,
    isReady: Boolean(registered),
    isLoadingHistory: history.isPending,
    isHistoryError: history.isError,
    refetchHistory: history.refetch,
    hasOlderMessages: history.hasNextPage,
    isLoadingOlder: history.isFetchingNextPage,
    loadOlder,
    send,
    resend,
    retry,
    stop,
    approve,
    cancelQueued,
  };
}

const isSteered = (message: AgentUIMessage) =>
  message.role === 'user' && message.metadata?.status === 'steered';

/**
 * Messages for the conversation, and the ones still waiting for the AI to take them in. One the reply took in shows
 * inside it; one not taken in waits while the AI works, and shows as an ordinary message otherwise (chats from
 * before the reply marked the spot, or a run that ended before reading it).
 */
export function splitWaiting(
  messages: AgentUIMessage[],
  busy: boolean,
): { visible: AgentUIMessage[]; waiting: AgentUIMessage[] } {
  if (!messages.some(isSteered)) return { visible: messages, waiting: [] };
  const taken = new Set(
    messages.flatMap((message) =>
      message.role === 'assistant'
        ? message.parts.flatMap((part) => (part.type === 'data-steer' ? [part.data.messageId] : []))
        : [],
    ),
  );
  const waiting = busy
    ? messages.filter((message) => isSteered(message) && !taken.has(message.id))
    : [];
  return {
    visible: messages.filter((message) => !taken.has(message.id) && !waiting.includes(message)),
    waiting,
  };
}

const placeholders = new Map<string, RegisteredChat>();

/** An inert chat `useChat` can hold before history has loaded (never streams, never registered). */
function registerPlaceholder(projectId: string, sessionId: string): RegisteredChat {
  const key = `${projectId}:${sessionId}`;
  let placeholder = placeholders.get(key);
  if (!placeholder) {
    placeholder = createInertChat(projectId, sessionId);
    placeholders.set(key, placeholder);
  }
  return placeholder;
}

/** Deliberately not `registerChat`: it must never end up in the registry with an empty history. */
function createInertChat(projectId: string, sessionId: string): RegisteredChat {
  const transport = new AgentChatTransport(projectId, sessionId);
  return {
    chat: new Chat<AgentUIMessage>({ id: `placeholder-${sessionId}`, transport }),
    transport,
  };
}

/** Stop for whatever this chat is running, from outside the chat panel (the builder's Esc shortcut). */
export async function stopSession(projectId: string, sessionId: string): Promise<void> {
  const runId = getRegisteredChat(sessionId)?.transport.currentRunId;
  if (runId) {
    await abortRun(projectId, runId).catch(() => undefined);
  }
}
