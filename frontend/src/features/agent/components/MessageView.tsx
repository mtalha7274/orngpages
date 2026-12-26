import {
  type ApprovalData,
  type BackendAskData,
  type ChatCard,
  type CreditsData,
  type AgentUIMessage,
  type AgentUIMessagePart,
  OptionsPromptSchema,
  type OptionsPromptData,
  type PlanItem,
  type StepData,
  type StockPhoto,
} from '@repo/shared/agent';
import type { SecretRequestData } from '@repo/shared/app';
import { Check, Clock, Plug, SquareDashedMousePointer, X } from 'lucide-react';
import { CopyButton } from '@/components/common/CopyButton';
import { type ReactNode, useState } from 'react';
import type { WorkingPhase } from '@/components/agent/WorkingStatus';
import { WorkingDots } from '@/components/agent/WorkingStatus';
import { isDev } from '@/lib/env';
import { ChatBackendAsk } from '@/features/backend/ChatBackendAsk';
import { cn } from '@/lib/utils';
import { liveStatusText, useBuildStatusLog, useElapsed } from '../build-status';
import { useChatLocation } from '../chat-location';
import { changeSetIdsOf } from '../code-link';
import { formatExactTime, formatRelativeTime } from '../format-time';
import { CardRenderer } from './cards/CardRenderer';
import { MessageFileChip } from './FileChip';
import { MarkdownText } from './MarkdownText';
import { TextFileSheet } from './TextFileSheet';
import { CreditsTag } from './parts/CreditsTag';
import { SecretRecord } from './SecretRequestCard';
import { ApprovalRecord } from './parts/ApprovalCard';
import { CompactionDivider } from './parts/CompactionDivider';
import { BeforePublish } from './parts/BeforePublish';
import { PlanChecklist } from './parts/PlanChecklist';
import { SeeTheCode } from './parts/SeeTheCode';
import { StepGroup } from './parts/StepRow';

/** What a message can do. Questions, go-aheads and keys are answered in the dock (`AskDock`), not here. */
export interface MessageActions {
  onUsePhoto: (photo: StockPhoto) => void;
  /** Sends a message as the owner (the out-of-credits card's Continue). */
  onSendText: (text: string, optionId?: string) => void;
  onRedoComposer: (text: string) => void;
  onCancelQueued: (messageId: string, runId: string) => void;
  /** The chat is switched off: its messages can be read, not answered. */
  readOnly?: boolean;
  /** A message that didn't go through, sent again as it was. */
  onResend: (messageId: string) => void;
}

interface MessageViewProps extends MessageActions {
  message: AgentUIMessage;
  streaming: boolean;
  /** Options and approvals are only actionable on the latest reply (F7.4.3). Next-step chips aren't shown: a reply
   * ends with its text, like Bolt's. */
  isLatest: boolean;
  /** The owner's next message after this reply, if any (CE1.13.5: an Unlock card already used). */
  nextUserText?: string | null;
}

type Block =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'plan'; key: string }
  | { kind: 'steps'; key: string; steps: StepData[] }
  | { kind: 'card'; key: string; card: ChatCard }
  | { kind: 'options'; key: string; options: OptionsPromptData }
  | { kind: 'secret'; key: string; secret: SecretRequestData }
  | { kind: 'backend'; key: string; backend: BackendAskData }
  | { kind: 'approval'; key: string; approval: ApprovalData }
  | { kind: 'compaction'; key: string }
  | { kind: 'capability'; key: string; label: string }
  | { kind: 'steer'; key: string; text: string };

/** A row worth showing: running now, or finished with a change or a summary (reads, searches and checks go). */
function shown(step: StepData): boolean {
  return (
    step.status === 'running' ||
    (step.status === 'done' && Boolean(step.changeSetId || step.summary))
  );
}

/** Folds a reply's parts into what the owner sees, in order. Tool parts never render; runs of step parts
 * become one group. */
function toBlocks(parts: AgentUIMessagePart[]): {
  blocks: Block[];
  plan: PlanItem[] | null;
  /** PLAN-MODE-PLAN PM1: the planner's words for the owner, carried by the plan part. */
  planDraft: string | null;
  credits: CreditsData | null;
  /** CP3.2: a planned build's changes, under the step that made them. */
  changes: Map<string, StepData[]>;
  /** The step running now, or the file being written: what the plan card's live line says. */
  live: string | null;
} {
  const blocks: Block[] = [];
  // Set inside the loop below; typed wide so the checks after it aren't narrowed to their starting `null`.
  let plan = null as PlanItem[] | null;
  let planDraft = null as string | null;
  let credits: CreditsData | null = null;
  parts.forEach((part, index) => {
    const key = `${part.type}-${index}`;
    switch (part.type) {
      case 'text': {
        // No em dashes in the product's text, streamed replies included (the backend cleans saved ones too).
        const text = part.text.replaceAll(/\s*\u2014\s*/g, ', ');
        if (text.trim()) {
          const last = blocks.at(-1);
          if (last?.kind === 'text') {
            last.text += `\n\n${text}`;
          } else {
            blocks.push({ kind: 'text', key, text });
          }
        }
        break;
      }
      case 'data-step': {
        const last = blocks.at(-1);
        if (last?.kind === 'steps') {
          const existing = last.steps.findIndex((step) => step.toolCallId === part.data.toolCallId);
          if (existing === -1) {
            last.steps.push(part.data);
          } else {
            last.steps[existing] = part.data;
          }
        } else {
          blocks.push({ kind: 'steps', key, steps: [part.data] });
        }
        break;
      }
      case 'data-card':
        blocks.push({ kind: 'card', key, card: part.data });
        break;
      case 'data-options':
        blocks.push({ kind: 'options', key, options: part.data });
        break;
      // Owner-supplied details appear in the composer dock, never as a bulky card in the conversation.
      case 'data-details':
        break;
      case 'data-secret':
        blocks.push({ kind: 'secret', key, secret: part.data });
        break;
      case 'data-backend':
        blocks.push({ kind: 'backend', key, backend: part.data });
        break;
      case 'data-approval':
        blocks.push({ kind: 'approval', key, approval: part.data });
        break;
      case 'data-compaction':
        blocks.push({ kind: 'compaction', key });
        break;
      // CAPABILITIES-PLAN CB3: the AI turned on Database, Users… for this request.
      case 'data-capability':
        blocks.push({ kind: 'capability', key, label: part.data.label });
        break;
      // A message the owner added while it worked, where the AI took it in.
      case 'data-steer':
        blocks.push({ kind: 'steer', key, text: part.data.text });
        break;
      case 'data-plan':
        // CP1.1: the plan sits where its part first appeared in the reply, not at the top.
        if (plan === null) {
          blocks.push({ kind: 'plan', key });
        }
        plan = part.data.items;
        planDraft = part.data.draft ?? null;
        break;
      case 'data-credits':
        credits = part.data;
        break;
      default:
        break;
    }
  });
  const allSteps = blocks.flatMap((block) => (block.kind === 'steps' ? block.steps : []));
  const planned = plan?.some((item) => /^p\d+$/.test(item.id)) ?? false;
  const changes = new Map<string, StepData[]>();
  // Only changes are rows (CP3.4): reads, searches and checks only feed the live line, and failed steps are the AI's
  // own retries (the reply says plainly if something couldn't be done). Owners never see the technical detail.
  const visible = blocks.flatMap((block): Block[] => {
    if (block.kind !== 'steps') {
      return [block];
    }
    const rest: StepData[] = [];
    for (const step of block.steps) {
      if (planned && step.planItemId && step.status === 'done' && step.changeSetId) {
        changes.set(step.planItemId, [...(changes.get(step.planItemId) ?? []), step]);
      } else if (!(planned && step.planItemId) && shown(step)) {
        rest.push(step);
      }
    }
    return rest.length > 0 ? [{ ...block, steps: rest }] : [];
  });
  const lastTool = parts.findLast((part) => part.type.startsWith('tool-'));
  const live =
    allSteps.findLast((step) => step.status === 'running')?.label ??
    (lastTool && 'state' in lastTool && lastTool.state === 'input-streaming'
      ? toolWritingLabel(lastTool.type)
      : null);
  return { blocks: visible, plan, planDraft, credits, changes, live };
}

/** What the model is doing while it writes a tool call's input (a batch of files can take a minute). */
function toolWritingLabel(type: string): string {
  if (type === 'tool-write_files' || type === 'tool-write_file') {
    return 'Writing the pages…';
  }
  if (type === 'tool-edit_files' || type === 'tool-edit_file') {
    return 'Making changes…';
  }
  return 'Working on it…';
}

/** CP1.2: where a planned build is, for the slot above the message field. Null for a turn with no plan to show. */
export function planProgress(
  message: AgentUIMessage,
): { done: number; total: number; step: string; live: string | null } | null {
  const { plan, live } = toBlocks(message.parts);
  if (!plan || plan.length === 0 || !plan.some((item) => /^p\d+$/.test(item.id))) {
    return null;
  }
  const done = plan.filter((item) => item.status === 'done').length;
  const current = plan.find((item) => item.status === 'in_progress');
  return current ? { done, total: plan.length, step: current.title, live } : null;
}

/** Words are arriving right now: the last text part is still streaming (not just "the last block is text"). */
function textArriving(parts: AgentUIMessagePart[]): boolean {
  const last = parts.findLast((part) => part.type === 'text' || part.type.startsWith('tool-'));
  return last?.type === 'text' && last.state === 'streaming';
}

/**
 * R4: what the AI is likely doing while nothing is visibly happening, or null when something is (words
 * arriving, a step running, a card waiting). That includes the model writing a tool call's input, which for a
 * batch of files can take a minute with no step row yet.
 */
function workingPhase(
  parts: AgentUIMessagePart[],
  blocks: Block[],
  credits: CreditsData | null,
): WorkingPhase | null {
  if (textArriving(parts)) {
    return null;
  }
  const last = blocks.at(-1);
  if (
    last?.kind === 'approval' ||
    last?.kind === 'options' ||
    last?.kind === 'secret' ||
    (last?.kind === 'steps' && last.steps.some((step) => step.status === 'running'))
  ) {
    return null;
  }
  const building =
    credits?.action === 'redesign' || credits?.action === 'section' || credits?.action === 'build';
  const lastTool = parts.findLast((part) => part.type.startsWith('tool-'));
  if (lastTool && 'state' in lastTool && lastTool.state === 'input-streaming') {
    return building ? 'build' : 'light';
  }
  const lastStep = blocks.flatMap((block) => (block.kind === 'steps' ? block.steps : [])).at(-1);
  if (!lastStep) {
    return building ? 'build' : 'start';
  }
  if (/check/i.test(lastStep.label) || (lastStep.changeSetId && !building)) {
    return 'afterEdit';
  }
  return building ? 'build' : 'light';
}

/** Whether a streaming reply has anything to show yet (else the list shows the AI working in its place). */
export function hasVisibleContent(message: AgentUIMessage): boolean {
  const { blocks, plan } = toBlocks(message.parts);
  return blocks.length > 0 || plan !== null;
}

/**
 * A question the AI asked, as it stays in the conversation: the question and what was picked. It is answered in the
 * dock above the message field (`QuestionDock`), never here.
 */
function AskedQuestion({ data: stored }: { data: OptionsPromptData }) {
  const data = OptionsPromptSchema.parse(stored);
  const picked = data.options.filter(
    (option) => data.answeredOptionIds.includes(option.id) || data.answeredOptionId === option.id,
  );
  return (
    <div className="flex w-full flex-col gap-1 px-1 text-sm">
      <p className="text-muted-foreground">{data.question}</p>
      {picked.map((option) => (
        <p key={option.id} className="flex items-center gap-1.5 font-medium">
          <Check aria-hidden className="size-3.5 text-success" />
          {option.label}
        </p>
      ))}
    </div>
  );
}

/**
 * One quiet line saying what the AI is doing right now. BUILDER-ENHANCEMENTS J9: a build's phase in code's words
 * ("The first draft had 3 problems. Fixing them, try 2 of 4"), else the running step's own label, never a guess; and
 * how long it has run, once that's a minute. A planned build's line shows only a phase (its plan card shows the rest).
 */
function LiveStatus({
  label,
  planned,
  createdAt,
}: {
  label: string | null;
  planned: boolean;
  createdAt: string | undefined;
}) {
  const location = useChatLocation();
  const log = useBuildStatusLog(location?.projectId ?? '', location?.sessionId ?? null);
  const latest = log.at(-1);
  // The plan card already says "Planning your project…".
  const phaseText = planned && latest?.phase === 'plan' ? null : liveStatusText(latest);
  const text = phaseText ?? (planned ? null : (label ?? 'Thinking…'));
  const elapsed = useElapsed(latest?.startedAt ?? createdAt);
  if (!text) {
    return null;
  }
  return (
    <output className="flex items-center gap-3 px-1 text-sm text-muted-foreground">
      <WorkingDots />
      <span key={text} className="animate-in duration-300 fade-in">
        {text}
        {elapsed && <span className="text-muted-foreground/70 tabular-nums"> · {elapsed}</span>}
      </span>
    </output>
  );
}

/** CP4.3: Pexels asks for a credit where its photos are used. */
function PexelsCredit() {
  return (
    <p className="px-1 text-xs text-muted-foreground">
      Photos from{' '}
      <a
        href="https://www.pexels.com"
        target="_blank"
        rel="noopener noreferrer"
        className="underline"
      >
        Pexels
      </a>
    </p>
  );
}

/** The owner's words, in a soft bubble on the right, in the side panels' colour (the project menu's). The AI's replies have no bubble: they read across the panel. */
function UserBubble({ children }: { children: ReactNode }) {
  return (
    <div className="max-w-full rounded-xl bg-rail px-4 py-2.5 text-[0.9375rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap ring-1 ring-separator">
      {children}
    </div>
  );
}

/**
 * Development builds only: which models the turn called (the router, the planner, the lane's model, the visual check,
 * fallbacks), so a reply can be traced to its model. Never shown in production, where the backend doesn't send it.
 */
function ModelsUsed({ metadata }: { metadata: AgentUIMessage['metadata'] }) {
  if (!isDev) {
    return null;
  }
  const models =
    metadata?.models ??
    (metadata?.model ? [{ purpose: 'reply', model: metadata.model, calls: 1 }] : []);
  if (models.length === 0) {
    return null;
  }
  return (
    <p className="px-1 font-mono text-[11px] leading-relaxed text-muted-foreground/80">
      {models.map((entry, index) => (
        <span key={`${entry.purpose}:${entry.model}`}>
          {index > 0 && ' · '}
          {entry.purpose}: {entry.model}
          {entry.calls > 1 && ` ×${entry.calls}`}
        </span>
      ))}
    </p>
  );
}

/** Under a message: its time, and a quiet copy button (shown on hover from wide screens, always on touch). */
function MessageFooter({ createdAt, copy }: { createdAt: string | undefined; copy: string }) {
  return (
    <div className="flex items-center gap-0.5">
      <Timestamp createdAt={createdAt} />
      {copy.trim() && (
        <CopyButton
          value={copy.trim()}
          iconOnly
          label="Copy message"
          className="size-6 opacity-100 transition-opacity duration-200 focus-visible:opacity-100 [&_svg]:size-3.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/message:opacity-100"
        />
      )}
    </div>
  );
}

function Timestamp({ createdAt }: { createdAt: string | undefined }) {
  if (!createdAt) {
    return null;
  }
  return (
    <time
      dateTime={createdAt}
      title={formatExactTime(createdAt)}
      className="px-1 text-[11px] text-muted-foreground"
    >
      {formatRelativeTime(createdAt)}
    </time>
  );
}

/** FA4.2: the files on an owner's message; a chip opens the file in a side sheet. */
function MessageFiles({
  messageId,
  files,
}: {
  messageId: string;
  files: NonNullable<AgentUIMessage['metadata']>['textFiles'];
}) {
  const location = useChatLocation();
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = files.find((file) => file.id === openId) ?? null;
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {files.map((file) => (
        <MessageFileChip
          key={file.id}
          name={file.name}
          chars={file.chars}
          onOpen={() => setOpenId(file.id)}
        />
      ))}
      {location && opened && (
        <TextFileSheet
          projectId={location.projectId}
          sessionId={location.sessionId}
          messageId={messageId}
          file={opened}
          open
          onOpenChange={(open) => {
            if (!open) setOpenId(null);
          }}
        />
      )}
    </div>
  );
}

function UserMessage({
  message,
  onCancelQueued,
  onResend,
}: {
  message: AgentUIMessage;
  onCancelQueued: MessageActions['onCancelQueued'];
  onResend: MessageActions['onResend'];
}) {
  const metadata = message.metadata;
  const text = message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n');
  const files = message.parts.filter((part) => part.type === 'file');
  const textFiles = metadata?.textFiles ?? [];
  const status = metadata?.status;
  return (
    <div className="group/message flex animate-pop-right flex-row-reverse items-end gap-2.5">
      <div className="flex max-w-[85%] min-w-0 flex-col items-end gap-2">
        {(metadata?.sectionRefs ?? []).length > 0 && (
          <div className="flex flex-wrap gap-1">
            {metadata!.sectionRefs.map((ref) => (
              <span
                key={`${ref.sectionId}:${ref.source ?? ''}`}
                className="flex animate-pop items-center gap-1.5 rounded-md bg-mist px-2 py-0.5 text-xs font-medium"
              >
                <SquareDashedMousePointer aria-hidden className="size-3 text-muted-foreground" />
                {ref.label}
              </span>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((file) =>
              file.type === 'file' ? (
                <img
                  key={file.url}
                  src={file.url}
                  alt={file.filename ?? 'Attached image'}
                  className="size-16 animate-pop rounded-md border object-cover"
                />
              ) : null,
            )}
          </div>
        )}
        {textFiles.length > 0 && <MessageFiles messageId={message.id} files={textFiles} />}
        {/* FA1.5: a message of only files shows just its chips. */}
        {text.trim() && (
          <div className={cn(status === 'cancelled' && 'opacity-50')}>
            <UserBubble>{text}</UserBubble>
          </div>
        )}
        {status === 'queued' && (
          <span className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
            <Clock aria-hidden className="size-3" />
            Waiting: this is next
            {metadata?.runId && (
              <button
                type="button"
                aria-label="Cancel this message"
                onClick={() => onCancelQueued(message.id, metadata.runId!)}
                className="rounded-full p-0.5 hover:bg-mist"
              >
                <X aria-hidden className="size-3" />
              </button>
            )}
          </span>
        )}
        {status === 'cancelled' && (
          <span className="px-1 text-[11px] text-muted-foreground">Cancelled</span>
        )}
        {status === 'failed' && (
          <span className="flex animate-in items-center gap-1.5 px-1 text-[11px] text-destructive duration-200 fade-in motion-reduce:animate-none">
            Not sent
            <button
              type="button"
              onClick={() => onResend(message.id)}
              className="rounded-sm font-medium underline underline-offset-2 hover:no-underline"
            >
              Send again
            </button>
          </span>
        )}
        <MessageFooter createdAt={metadata?.createdAt} copy={text} />
      </div>
    </div>
  );
}

/** One chat message, rendered from its parts (A8.3.1). */
export function MessageView({
  message,
  streaming,
  isLatest,
  nextUserText = null,
  ...actions
}: MessageViewProps) {
  if (message.role === 'user') {
    return (
      <UserMessage
        message={message}
        onCancelQueued={actions.onCancelQueued}
        onResend={actions.onResend}
      />
    );
  }
  const { blocks, plan, planDraft, credits, changes, live } = toBlocks(message.parts);
  if (blocks.length === 0 && !plan) {
    return null;
  }
  const status = message.metadata?.status;
  const onlyDivider = blocks.length === 1 && blocks[0]!.kind === 'compaction' && !plan;
  if (onlyDivider) {
    return <CompactionDivider />;
  }
  const phase = streaming ? workingPhase(message.parts, blocks, credits) : null;
  const typing = streaming && textArriving(message.parts);
  const usedPhotos = message.parts.some((part) => part.type === 'tool-search_stock_photos');
  const changeSetIds = streaming ? [] : changeSetIdsOf(message.parts);
  // PM1: an empty plan is the "Planning…" state, shown only while nothing has come after it (the planner failed,
  // or asked questions instead) and the reply is still going.
  const planning =
    streaming && plan !== null && plan.length === 0 && blocks.at(-1)?.kind === 'plan';

  return (
    // Full width, no bubble: the reply reads like a page, as in Claude and Lovable.
    <div className="group/message flex animate-in flex-col items-start gap-3.5 duration-500 fade-in">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'plan':
            if (plan === null || (plan.length === 0 && !planning)) {
              return null;
            }
            return (
              <PlanChecklist
                key={block.key}
                items={plan}
                draft={planDraft ?? undefined}
                streaming={streaming}
                changes={changes}
                collapsible={!isLatest}
                onRedoComposer={actions.onRedoComposer}
              />
            );
          case 'text':
            return (
              <div
                key={block.key}
                className="w-full px-1 text-[0.9375rem] leading-relaxed [overflow-wrap:anywhere]"
              >
                <MarkdownText text={block.text} />
                {typing && index === blocks.length - 1 && (
                  <span
                    aria-hidden
                    className="ml-0.5 inline-block h-4 w-1 animate-pulse rounded-full bg-current align-middle"
                  />
                )}
              </div>
            );
          case 'steps':
            return (
              <StepGroup
                key={block.key}
                steps={block.steps}
                streaming={streaming}
                onRedoComposer={actions.onRedoComposer}
              />
            );
          case 'card':
            return (
              <div key={block.key} className="w-full">
                <CardRenderer
                  card={block.card}
                  onUsePhoto={actions.onUsePhoto}
                  onContinue={
                    isLatest && !streaming ? () => actions.onSendText('Continue') : undefined
                  }
                  onSendText={isLatest && !streaming ? actions.onSendText : undefined}
                  nextUserText={nextUserText}
                />
              </div>
            );
          case 'options':
            // An open question on the latest reply is answered in the dock above the message field.
            if (isLatest && !streaming && block.options.answeredOptionId === null) {
              return null;
            }
            return <AskedQuestion key={block.key} data={block.options} />;
          // PRODUCT-REVIEW §2.7: an open go-ahead or key on the latest reply is asked in the dock above the message
          // field; the conversation keeps a one-line record.
          case 'secret':
            if (isLatest && !streaming && block.secret.answer === null) {
              return null;
            }
            return <SecretRecord key={block.key} data={block.secret} />;
          case 'approval':
            if (isLatest && !streaming && block.approval.answer === null) {
              return null;
            }
            return <ApprovalRecord key={block.key} data={block.approval} />;
          // EB9.3: stays where it was asked, since a waiting change is answered while the work goes on.
          case 'backend':
            return (
              <ChatBackendAsk
                key={block.key}
                data={block.backend}
                onSend={
                  isLatest && !streaming && !actions.readOnly && nextUserText === null
                    ? actions.onSendText
                    : undefined
                }
              />
            );
          case 'compaction':
            return (
              <div key={block.key} className="w-full">
                <CompactionDivider />
              </div>
            );
          case 'capability':
            return (
              <p
                key={block.key}
                className="flex animate-in items-center gap-2 rounded-xl border border-separator px-3 py-2 text-[13px] text-muted-foreground duration-300 fade-in"
              >
                <Plug aria-hidden className="size-3.5 shrink-0 text-foreground" />
                {block.label}
              </p>
            );
          case 'steer':
            return (
              <div key={block.key} className="flex w-full animate-pop-right justify-end">
                <div className="max-w-[85%] min-w-0">
                  <UserBubble>{block.text}</UserBubble>
                </div>
              </div>
            );
          default:
            return null;
        }
      })}
      {status === 'stopped' && <p className="px-1 text-xs text-muted-foreground">Stopped</p>}
      {credits && !streaming && <CreditsTag credits={credits} />}
      {streaming ? (
        // The real current action (CP3.4, J9), never a guess; a planned build's steps are on its plan card, so under it
        // only the build's phase shows.
        phase && (
          <LiveStatus
            label={live}
            planned={Boolean(plan?.length) || planning}
            createdAt={message.metadata?.createdAt}
          />
        )
      ) : (
        <>
          {usedPhotos && <PexelsCredit />}
          {changeSetIds.length > 0 && <SeeTheCode changeSetIds={changeSetIds} />}
          {isLatest && <BeforePublish message={message} />}
          <MessageFooter
            createdAt={message.metadata?.createdAt}
            copy={blocks
              .flatMap((block) => (block.kind === 'text' ? [block.text] : []))
              .join('\n\n')}
          />
          <ModelsUsed metadata={message.metadata} />
        </>
      )}
    </div>
  );
}
