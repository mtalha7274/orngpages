import type { OwnerFact } from '@repo/shared';
import { type DetailsFormData, dockedDetails, type StockPhoto } from '@repo/shared/agent';
import type { SecretRequestData } from '@repo/shared/app';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WaitingMessages } from './WaitingMessages';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import type { useSectionSelect } from '@/features/builder/use-section-select';
import { saveSecret, secretsKey } from '@/features/app/api';
import { AllowanceNotice } from '@/features/app/AllowanceNotice';
import { saveDetails, skipDetails } from '../api';
import { projectQuery } from '@/features/projects/api';
import type { PendingPrompt } from '@/features/onboarding/start-from-prompt';
import { useDraftPrefillStore } from '../draft-store';
import { chatErrorCopy } from '../error-copy';
import { useProjectLive } from '../live-store';
import { ChatLocationContext } from '../chat-location';
import { useAgentChat } from '../use-agent-chat';
import type { useCurrentSession } from '../use-sessions';
import { ChatEmptyState } from './ChatEmptyState';
import { PlanProgressSlot } from './PlanProgressSlot';
import { Composer, type ComposerHandle, type ComposerSubmit } from './Composer';
import { DropOverlay, useFileDrop } from './FileDrop';
import { AskDock, openAsk } from './AskDock';
import { factMessage, factQuestion, MissingFactChips, useMissingFacts } from './MissingFacts';
import { QuestionDock } from './QuestionDock';
import { MessageList } from './MessageList';

const DRAFT_KEY_PREFIX = 'orngpages-chat-draft:';

function readDraft(sessionId: string): string {
  try {
    return sessionStorage.getItem(`${DRAFT_KEY_PREFIX}${sessionId}`) ?? '';
  } catch {
    return '';
  }
}

function writeDraft(sessionId: string, text: string) {
  try {
    if (text) {
      sessionStorage.setItem(`${DRAFT_KEY_PREFIX}${sessionId}`, text);
    } else {
      sessionStorage.removeItem(`${DRAFT_KEY_PREFIX}${sessionId}`);
    }
  } catch {
    // Storage unavailable (private mode); the draft just won't survive a reload.
  }
}

/** CHAT-ATTACHMENTS-PLAN FA3: a file the server refused (invalid, too big together, the day's limit) says why. */
function sendErrorCopy(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 413) {
      return 'These files are too big together.';
    }
    if (error.code === 'TEXT_FILE_INVALID' || error.code === 'TEXT_FILES_DAILY_LIMIT') {
      return error.message;
    }
  }
  return "That message didn't go through. Please try again.";
}

interface AgentChatPanelProps {
  projectId: string;
  sessions: ReturnType<typeof useCurrentSession>;
  select: ReturnType<typeof useSectionSelect>;
  /** MCP-FIRST-PLAN MF1.7: earlier chats, to read only. */
  readOnly?: boolean;
}

/** The chat side of the builder (A8): the open chat's conversation and composer. */
export function AgentChatPanel({ projectId, sessions, select, readOnly }: AgentChatPanelProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {sessions.isError ? (
        <div className="flex flex-1 items-center justify-center p-4">
          <InlineError message="Your chats didn't load." onRetry={() => void sessions.refetch()} />
        </div>
      ) : sessions.current ? (
        // Keyed by chat, so switching chats starts from that chat's own state (its stream keeps running).
        <Conversation
          key={sessions.current.id}
          projectId={projectId}
          sessionId={sessions.current.id}
          select={select}
          readOnly={readOnly}
        />
      ) : (
        <FullPageSpinner />
      )}
    </div>
  );
}

/** One chat's messages and composer. The new-site screen shows it on its own, with its own empty state. */
export function Conversation({
  projectId,
  sessionId,
  select,
  emptyState,
  initialMessage,
  readOnly = false,
}: {
  projectId: string;
  sessionId: string;
  select: ReturnType<typeof useSectionSelect>;
  emptyState?: ReactNode;
  /** MCP-FIRST-PLAN MF1.7: the AI chat is off; earlier chats are shown to read, with nothing to send. */
  readOnly?: boolean;
  /** EXPERIENCE-PLAN U1.2: sent once as the first message of an empty chat (the landing page's description). */
  initialMessage?: PendingPrompt | null;
}) {
  const chat = useAgentChat(projectId, sessionId);
  const live = useProjectLive(projectId);
  const [draft, setDraft] = useState(() => readDraft(sessionId));
  const composer = useRef<ComposerHandle>(null);
  const drop = useFileDrop((files) => composer.current?.addFiles(files));
  const location = useMemo(() => ({ projectId, sessionId }), [projectId, sessionId]);
  // Only a prefill meant for this site (or for whichever site is open) lands here.
  // A read-only panel (earlier chats beside "Your AI") leaves it to the message field (YOUR-AI-PLAN YA3.6).
  const draftPrefill = useDraftPrefillStore((state) =>
    !readOnly && (state.projectId === null || state.projectId === projectId) ? state.text : null,
  );
  const working = chat.status === 'submitted' || chat.status === 'streaming';
  // PLAN-MODE-PLAN PM3 / PRODUCT-REVIEW §2.7: whatever the latest reply asks (a choice, facts, a go-ahead, a key)
  // takes the message field's place until answered or closed.
  const [dismissedAsk, setDismissedAsk] = useState<string | null>(null);
  const open = working || chat.isLoadingHistory ? null : openAsk(chat.messages);
  const ask = open && `${open.messageId}:${open.kind}` !== dismissedAsk ? open : null;
  // BUILDER-QUALITY-PLAN BQ5.3: facts only the owner knows, offered as chips once the site is built.
  const project = useQuery(projectQuery(projectId)).data;
  const missingFacts = useMissingFacts(projectId, project?.missingFacts ?? []);
  const [askingFact, setAskingFact] = useState<OwnerFact | null>(null);

  useEffect(() => writeDraft(sessionId, draft), [sessionId, draft]);

  // "Ask AI" on a selected element pulls focus to the composer, where its chip already sits.
  useEffect(() => {
    if (select.focusNonce > 0) {
      document.getElementById('chat-composer')?.focus();
    }
  }, [select.focusNonce]);

  // "Ask AI to fix" from the publish dialog (F9.2.2) prefills the composer from outside the chat.
  // Tracked by the store's counter, not the text: the same button pressed twice prefills twice.
  const prefillNonce = useDraftPrefillStore((state) => state.nonce);
  const prefillSends = useDraftPrefillStore((state) => state.send);
  const prefillOption = useDraftPrefillStore((state) => state.optionId);
  const [appliedPrefill, setAppliedPrefill] = useState(0);
  const [sendPrefill, setSendPrefill] = useState<{ text: string; optionId: string | null } | null>(
    null,
  );
  if (draftPrefill !== null && prefillNonce !== appliedPrefill) {
    setAppliedPrefill(prefillNonce);
    // J10: the building canvas's Continue goes as the owner's message; everything else is typed in for them.
    if (prefillSends) {
      setSendPrefill({ text: draftPrefill, optionId: prefillOption });
    } else {
      setDraft(draftPrefill);
    }
  }
  useEffect(() => {
    if (appliedPrefill !== 0) {
      useDraftPrefillStore.getState().clear();
      if (sendPrefill === null) {
        document.getElementById('chat-composer')?.focus();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per prefill
  }, [appliedPrefill]);

  const send = (input: Parameters<typeof chat.send>[0]) => {
    // MF1.7: nothing goes from a chat kept to read (a card's button in an old message does nothing).
    if (readOnly) return;
    chat.send(input).catch((error: unknown) => {
      toast.error(sendErrorCopy(error));
    });
  };

  // Sent once the chat is there: opened for this very message (the "AI chat" tab), it's still loading.
  const canSend = chat.isReady && !chat.isLoadingHistory;
  useEffect(() => {
    if (sendPrefill !== null && canSend) {
      setSendPrefill(null);
      send(
        sendPrefill.optionId
          ? { text: sendPrefill.text, optionId: sendPrefill.optionId }
          : { text: sendPrefill.text },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per Continue
  }, [sendPrefill, canSend]);

  const initialSent = useRef(false);
  const readyForInitial =
    !readOnly &&
    Boolean(initialMessage) &&
    !chat.isLoadingHistory &&
    chat.isReady &&
    chat.messages.length === 0 &&
    !working;
  useEffect(() => {
    if (readyForInitial && !initialSent.current && initialMessage) {
      initialSent.current = true;
      send(initialMessage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the empty chat is ready
  }, [readyForInitial]);

  const handleSubmit = ({ text, attachments, sectionRefs, textFiles }: ComposerSubmit) => {
    send({ text, attachments, sectionRefs, textFiles });
    select.clearSectionRefs();
  };

  const handleUsePhoto = (photo: StockPhoto) =>
    send({ text: `Use this photo (${photo.photographer})` });

  const queryClient = useQueryClient();
  // AD16: the key goes from the card to encrypted storage; the chat (and so the AI) only hears that it was saved.
  /** PROTOTYPE-QUALITY-PLAN PQ1.9: a details form answered in the dock is saved by code first (business details and the
   * store's bank and pickup details), then sent with its answer, so the AI only puts the values on the page. If the
   * save fails, the answers still go as a message. */
  const handleDetails = (details: DetailsFormData, text: string, answers: (string | null)[]) => {
    const { fields, values } = dockedDetails(details.fields, answers);
    if (Object.keys(values).length === 0) {
      send({ text });
      return;
    }
    saveDetails(projectId, {
      sessionId,
      formId: details.formId,
      title: details.title,
      fields,
      values,
    })
      .then(({ answer }) => send({ text, details: answer }))
      .catch(() => send({ text }));
  };

  const handleSecretSave = async (
    card: SecretRequestData,
    value: string,
  ): Promise<string | null> => {
    try {
      await saveSecret(projectId, card.name, {
        value,
        group: card.group,
        description: card.description,
        sessionId,
        formId: card.formId,
      });
      void queryClient.invalidateQueries({ queryKey: secretsKey(projectId) });
      send({ text: `I saved ${card.name} in Secrets.` });
      return null;
    } catch (error) {
      return isApiError(error) ? error.message : "That didn't save. Please try again.";
    }
  };
  const handleFormSkip = (formId: string) => {
    void skipDetails(projectId, sessionId, formId).catch(() => undefined);
  };
  if (chat.isHistoryError) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <InlineError message="This chat didn't load." onRetry={() => void chat.refetchHistory()} />
      </div>
    );
  }

  return (
    <ChatLocationContext value={location}>
      <div className="relative flex min-h-0 flex-1 flex-col" {...drop.handlers}>
        {drop.dragging && <DropOverlay />}
        {chat.isLoadingHistory || !chat.isReady ? (
          <div className="flex-1" />
        ) : chat.messages.length === 0 && !working ? (
          readOnly ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No earlier messages.</p>
          ) : (
            (emptyState ?? <ChatEmptyState onSuggestion={(text) => send({ text })} />)
          )
        ) : (
          <MessageList
            messages={chat.messages}
            status={chat.status}
            hasOlderMessages={chat.hasOlderMessages}
            isLoadingOlder={chat.isLoadingOlder}
            onLoadOlder={() => void chat.loadOlder()}
            onUsePhoto={handleUsePhoto}
            onSendText={(text) => send({ text })}
            onRedoComposer={(text) => setDraft((current) => text + current)}
            onCancelQueued={(messageId, runId) =>
              void chat.cancelQueued(messageId, runId).catch(() => undefined)
            }
          />
        )}

        {!readOnly && chat.status === 'error' && chat.error && (
          <div className="px-3 pt-2">
            <InlineError
              title="The AI ran into a problem"
              message={chatErrorCopy('UNKNOWN', chat.error.message)}
              onRetry={() => {
                chat.clearError();
                const lastUser = chat.messages.findLast((message) => message.role === 'user');
                const text = lastUser?.parts
                  .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                  .join('\n');
                if (text) {
                  send({ text });
                }
              }}
            />
          </div>
        )}

        <PlanProgressSlot
          messages={chat.messages}
          active={chat.status === 'submitted' || chat.status === 'streaming'}
        />
        {readOnly ? null : ask ? (
          <AskDock
            key={`${ask.messageId}:${ask.kind}`}
            ask={ask}
            onAnswer={(optionId, text) => send(optionId ? { text, optionId } : { text })}
            onApprove={(runId, toolCallId, approved) =>
              chat.approve(runId, toolCallId, approved).catch(() => {
                toast.error("That didn't go through. Please try again.");
              })
            }
            onSecretSave={handleSecretSave}
            onDetails={handleDetails}
            onSecretSkip={handleFormSkip}
            onDismiss={() => {
              setDismissedAsk(`${ask.messageId}:${ask.kind}`);
              requestAnimationFrame(() => document.getElementById('chat-composer')?.focus());
            }}
          />
        ) : askingFact ? (
          <QuestionDock
            key={askingFact}
            questions={[factQuestion(askingFact)]}
            onAnswer={(_optionId, text) => {
              missingFacts.markAsked(askingFact);
              setAskingFact(null);
              send({ text: factMessage(askingFact, text) });
            }}
            onDismiss={() => setAskingFact(null)}
          />
        ) : (
          <>
            {/* OFFER-PLAN OF3.4: a live app near or past an allowance, or emails owed. */}
            {!working && project?.status === 'PUBLISHED' && (
              <AllowanceNotice projectId={projectId} />
            )}
            {!working && !chat.isLoadingHistory && missingFacts.facts.length > 0 && (
              <MissingFactChips
                facts={missingFacts.facts}
                onAsk={setAskingFact}
                onDismiss={missingFacts.dismiss}
              />
            )}
            <WaitingMessages messages={chat.waiting} />
            <Composer
              ref={composer}
              working={working}
              budgetExceededUntil={live.budgetExceededUntil}
              sectionRefs={select.sectionRefs}
              onRemoveSectionRef={select.removeSectionRef}
              onSubmit={handleSubmit}
              ready={chat.isReady}
              onStop={() => void chat.stop()}
              value={draft}
              onValueChange={setDraft}
              draftKey={sessionId}
            />
          </>
        )}
      </div>
    </ChatLocationContext>
  );
}
