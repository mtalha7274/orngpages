import { Chat } from '@ai-sdk/react';
import { type AgentUIMessage, agentDataPartSchemas } from '@repo/shared/agent';
import type { QueryClient } from '@tanstack/react-query';
import { appKeys } from '@/features/app/api';
import { refreshCapabilities } from '@/features/capabilities/api';
import { queryKeys } from '@/lib/api/query-keys';
import { useLiveStore } from './live-store';
import { AgentChatTransport } from './transport';

export interface RegisteredChat {
  chat: Chat<AgentUIMessage>;
  transport: AgentChatTransport;
}

/** One AI SDK `Chat` per chat session, kept for the page's lifetime (A8.1.2): switching chats doesn't drop a run
 * that's still streaming in the background, and switching back shows it exactly where it is. */
const chats = new Map<string, RegisteredChat>();
const projectBySession = new Map<string, string>();
const listeners = new Set<() => void>();

export function getRegisteredChat(sessionId: string): RegisteredChat | undefined {
  return chats.get(sessionId);
}

/** For `useSyncExternalStore`: re-render when a chat is registered. */
export function subscribeToRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Replaces a chat's messages. The AI SDK `Chat` is an external store, updated through its own setter. */
export function updateMessages(
  chat: Chat<AgentUIMessage>,
  update: (messages: AgentUIMessage[]) => AgentUIMessage[],
): void {
  chat.messages = update(chat.messages);
}

export function registerChat(
  projectId: string,
  sessionId: string,
  initialMessages: AgentUIMessage[],
  queryClient: QueryClient,
): RegisteredChat {
  const existing = chats.get(sessionId);
  if (existing) {
    return existing;
  }
  const transport = new AgentChatTransport(projectId, sessionId);
  const live = useLiveStore.getState;
  const chat = new Chat<AgentUIMessage>({
    id: sessionId,
    messages: initialMessages,
    transport,
    dataPartSchemas: agentDataPartSchemas,
    onData: (part) => {
      switch (part.type) {
        case 'data-step': {
          const step = part.data;
          live().setWorking(projectId, sessionId, step.status === 'running' ? step.label : null);
          if (step.status === 'done' && step.changeSetId && step.summary) {
            live().setLastChangeSummary(projectId, step.changeSetId, step.summary);
          }
          break;
        }
        case 'data-page-updated': {
          const change = part.data;
          live().recordChange(projectId, {
            changeSetId: change.changeSetId,
            contentVersion: change.contentVersion,
            sectionIds: change.affectedSectionIds,
          });
          void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
          // A change can add or reshape tables (app/schema.json): Cloud → Database must not keep "No tables yet".
          void queryClient.invalidateQueries({ queryKey: appKeys.all(projectId) });
          break;
        }
        case 'data-build-status': {
          // J9: where the build is, in code's words (the chat's live line and the building canvas).
          live().setBuildStatus(projectId, sessionId, part.data);
          break;
        }
        case 'data-editing-section': {
          const editing = part.data;
          live().setEditing(projectId, editing.sectionIds, editing.active);
          break;
        }
        case 'data-queue': {
          // A queued message's run just started: its bubble stops saying "waiting".
          if (part.data.state === 'started') {
            const runId = transport.currentRunId;
            updateMessages(chat, (messages) =>
              messages.map((message) =>
                message.role === 'user' &&
                message.metadata?.status === 'queued' &&
                message.metadata.runId === runId
                  ? withStatus(message, 'complete')
                  : message,
              ),
            );
          }
          break;
        }
        case 'data-capability': {
          // CAPABILITIES-PLAN CB3: the project panel lists what the AI just turned on.
          refreshCapabilities(queryClient, projectId);
          break;
        }
        case 'data-intake-complete': {
          // The new-site chat is done asking: the project now has a name and opens in the builder.
          void queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) });
          void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
          break;
        }
        case 'data-credits': {
          // PRICING-PLAN P4.1: the balance chip follows every hold, charge and release.
          void queryClient.invalidateQueries({ queryKey: queryKeys.credits() });
          break;
        }
        case 'data-card': {
          if (part.data.kind === 'publish') {
            // A chat-initiated publish changes liveUrl/liveContentVersion (F9.3.4): the top bar reads those.
            void queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) });
          }
          break;
        }
        default:
          break;
      }
    },
    onFinish: () => {
      live().setWorking(projectId, sessionId, undefined);
      // The project's business details may have changed (BQ5.3: the facts still missing).
      void queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId), exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.credits() });
    },
    onError: () => {
      live().setWorking(projectId, sessionId, undefined);
    },
  });
  const registered = { chat, transport };
  chats.set(sessionId, registered);
  projectBySession.set(sessionId, projectId);
  for (const listener of listeners) {
    listener();
  }
  return registered;
}

export function withStatus(
  message: AgentUIMessage,
  status: NonNullable<AgentUIMessage['metadata']>['status'],
  runId?: string | null,
): AgentUIMessage {
  return {
    ...message,
    metadata: { ...message.metadata!, status, ...(runId === undefined ? {} : { runId }) },
  };
}

/** Tests and logout: forget every chat (their streams are aborted). */
export function clearChatRegistry(): void {
  for (const { chat } of chats.values()) {
    void chat.stop();
  }
  chats.clear();
  projectBySession.clear();
}

/** A transferred project must not retain private conversations or preview state in the former owner's tab. */
export async function clearProjectChats(projectId: string): Promise<void> {
  const stops: Promise<void>[] = [];
  for (const [sessionId, ownerProject] of projectBySession) {
    if (ownerProject !== projectId) continue;
    const entry = chats.get(sessionId);
    if (entry) {
      stops.push(entry.chat.stop());
      entry.chat.messages = [];
    }
    chats.delete(sessionId);
    projectBySession.delete(sessionId);
  }
  await Promise.allSettled(stops);
  useLiveStore.setState((state) => {
    const byProject = { ...state.byProject };
    delete byProject[projectId];
    return { byProject };
  });
  for (const listener of listeners) listener();
}
