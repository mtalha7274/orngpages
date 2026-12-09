import type {
  AgentUIMessage,
  ApprovalData,
  DetailsFormData,
  OptionsPromptData,
} from '@repo/shared/agent';
import { OptionsPromptSchema } from '@repo/shared/agent';
import type { SecretRequestData } from '@repo/shared/app';
import type { ReactNode } from 'react';
import { DetailsDock } from './DetailsDock';
import { ApprovalAsk } from './parts/ApprovalCard';
import { QuestionDock } from './QuestionDock';
import { SecretAsk } from './SecretRequestCard';

/**
 * PRODUCT-REVIEW §2.7: everything the AI asks the owner is answered in one place, the dock that takes the message
 * field's place: a choice or the planner's questions, facts only the owner knows, a go-ahead for a risky action, or
 * a key for Secrets. The conversation keeps a one-line record of each question and its answer.
 */
export type OpenAsk =
  | { kind: 'approval'; messageId: string; runId: string; approval: ApprovalData }
  | { kind: 'secret'; messageId: string; secret: SecretRequestData }
  | { kind: 'questions'; messageId: string; questions: OptionsPromptData[] }
  | { kind: 'details'; messageId: string; details: DetailsFormData };

/** The open question on the newest reply, when the chat is waiting on the owner (nothing sent since). A go-ahead
 * comes first, then a key, then choices, then facts. */
export function openAsk(messages: AgentUIMessage[]): OpenAsk | null {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') {
    return null;
  }
  const messageId = last.id;
  const parts = last.parts;
  for (const part of parts) {
    if (part.type === 'data-approval' && part.data.answer === null) {
      return {
        kind: 'approval',
        messageId,
        runId: last.metadata?.runId ?? last.id,
        approval: part.data,
      };
    }
  }
  for (const part of parts) {
    if (part.type === 'data-secret' && part.data.answer === null) {
      return { kind: 'secret', messageId, secret: part.data };
    }
  }
  const questions = parts.flatMap((part) =>
    part.type === 'data-options' && part.data.answeredOptionId == null
      ? [OptionsPromptSchema.parse(part.data)]
      : [],
  );
  if (questions.length > 0) {
    return { kind: 'questions', messageId, questions };
  }
  const details = parts.findLast(
    (part): part is Extract<AgentUIMessage['parts'][number], { type: 'data-details' }> =>
      part.type === 'data-details' && part.data.answer === null,
  );
  return details ? { kind: 'details', messageId, details: details.data } : null;
}

interface AskDockProps {
  ask: OpenAsk;
  /** A choice or a written answer, sent as the owner's message. */
  onAnswer: (optionId: string | null, text: string) => void;
  onApprove: (runId: string, toolCallId: string, approved: boolean) => Promise<void>;
  onSecretSave: (card: SecretRequestData, value: string) => Promise<string | null>;
  onSecretSkip: (formId: string) => void;
  /** PQ1.9: a details form's answers, saved by code before they're sent (each field's answer in field order). */
  onDetails: (details: DetailsFormData, text: string, answers: (string | null)[]) => void;
  /** The owner closed the dock to write their own message. */
  onDismiss: () => void;
}

/** The card a go-ahead or a key sits in: the same frame as the question dock. */
function DockFrame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <fieldset
        aria-label={label}
        className="flex min-w-0 animate-rise flex-col gap-1 rounded-xl bg-card p-2 shadow-soft ring-1 ring-border"
      >
        {children}
      </fieldset>
    </div>
  );
}

export function AskDock({
  ask,
  onAnswer,
  onApprove,
  onSecretSave,
  onSecretSkip,
  onDetails,
  onDismiss,
}: AskDockProps) {
  switch (ask.kind) {
    case 'approval':
      return (
        <DockFrame label="The AI asks for your go-ahead">
          <ApprovalAsk
            data={ask.approval}
            onAnswer={(approved) => onApprove(ask.runId, ask.approval.toolCallId, approved)}
          />
        </DockFrame>
      );
    case 'secret':
      return (
        <DockFrame label="The AI asks for a key">
          <SecretAsk
            data={ask.secret}
            onSave={(value) => onSecretSave(ask.secret, value)}
            onSkip={() => {
              onSecretSkip(ask.secret.formId);
              onDismiss();
            }}
          />
        </DockFrame>
      );
    case 'questions':
      return <QuestionDock questions={ask.questions} onAnswer={onAnswer} onDismiss={onDismiss} />;
    default:
      return (
        <DetailsDock
          details={ask.details}
          onAnswer={(text, answers) => onDetails(ask.details, text, answers)}
          onDismiss={onDismiss}
        />
      );
  }
}
