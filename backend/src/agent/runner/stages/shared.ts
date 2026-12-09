/** PRODUCT-REVIEW §2.1: small helpers every stage of a run uses. */
import type { PlanItem } from '@repo/shared/agent';
import type { AgentUIMessage } from '@repo/shared/agent';
import { type ModelMessage, type ToolSet } from 'ai';
import { uuidv7 } from 'uuidv7';
import { type RunErrorInfo, type RunStatus } from '../../../database/entities';
import { type BuiltContext } from '../../context/context-builder';
import { type BudgetThresholds } from '../../context/token-budget';
import {
  type AgentWriter,
  refillBudget,
  type RunToolState,
  withinCostBudget,
} from '../../tools/ai-sdk-adapter';

export function textOf(message: AgentUIMessage | null | undefined): string {
  return (message?.parts ?? [])
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}

export function writeText(writer: AgentWriter, text: string): void {
  const id = `text-${uuidv7()}`;
  writer.write({ type: 'text-start', id });
  writer.write({ type: 'text-delta', id, delta: text });
  writer.write({ type: 'text-end', id });
}

/** A reply as a plain assistant message, for the visual check, which starts from a fresh context (the files as they
 * are now) rather than the turn's exchange. */
export function asText(text: string): ModelMessage {
  return { role: 'assistant', content: text.trim() || '(no reply)' };
}

/** AQ3.1: assistant turns with nothing to send back (a model that answered nothing, or only thought): providers refuse
 * an assistant message with neither text nor tool calls, so a continued exchange leaves them out. */
export function sendable(messages: readonly ModelMessage[]): ModelMessage[] {
  return messages.filter(
    (message) =>
      message.role !== 'assistant' ||
      (typeof message.content === 'string'
        ? message.content.trim() !== ''
        : message.content.some(
            (part) =>
              part.type === 'tool-call' || (part.type === 'text' && part.text.trim() !== ''),
          )),
  );
}

/** AGENT-QUALITY-PLAN AQ3.4: an exchange handed to another model (a fallback) without the first model's reasoning
 * blocks, which mean nothing to another model and can be refused by it. Tool calls and results stay. */
export function withoutReasoning(messages: readonly ModelMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (message.role !== 'assistant' || typeof message.content === 'string') {
      return message;
    }
    const content = message.content
      .filter((part) => part.type !== 'reasoning')
      .map((part) => Object.assign({}, part, { providerOptions: undefined }));
    return { role: 'assistant', content };
  });
}

/** What a lane pass leaves for the visual check: its tools and budget. */
export interface LanePass {
  tools: ToolSet;
  thresholds: BudgetThresholds;
  built: BuiltContext;
  /** The last exchange with the model, so the visual check continues it (cache-friendly) instead of starting over. */
  conversation: ModelMessage[];
}

export interface RunOutcome {
  status: RunStatus;
  error: RunErrorInfo | null;
}

/**
 * A finished reply shows no work in progress: a plan step still open when the run ended goes back to pending, and a
 * step row whose tool never answered goes (2026-10-17: a finished turn kept spinning on "Add test profiles").
 */
export function settledReply(message: AgentUIMessage): AgentUIMessage {
  return {
    ...message,
    parts: message.parts.flatMap((part): AgentUIMessage['parts'] => {
      if (part.type === 'data-plan') {
        return [
          {
            ...part,
            data: {
              ...part.data,
              items: part.data.items.map((item) =>
                item.status === 'in_progress' ? { ...item, status: 'pending' as const } : item,
              ),
            },
          },
        ];
      }
      return part.type === 'data-step' && part.data.status === 'running' ? [] : [part];
    }),
  };
}

/** T2.2: the owner's checklist items not ticked yet. */
export function pendingItems(state: RunToolState): PlanItem[] {
  return state.requestList
    ? (state.plan ?? []).filter(
        (item) => item.status === 'pending' || item.status === 'in_progress',
      )
    : [];
}

/** Q1.2: whether the turn still has model calls and time left. */
export function hasBudget(state: RunToolState): boolean {
  return state.stepsUsed < state.maxSteps && Date.now() < state.deadline && withinCostBudget(state);
}

/**
 * Whether another pass (a plan round, a fix, the check, the summary) may start: `hasBudget`, but holding more of the
 * owner's balance first when what the run holds runs low, as every model call does (BQ0.4). Deciding on what the run
 * happened to hold stopped the caterer's golden build with a step left (2026-10-23).
 */
export async function canContinue(state: RunToolState): Promise<boolean> {
  return (
    state.stepsUsed < state.maxSteps && Date.now() < state.deadline && (await refillBudget(state))
  );
}
