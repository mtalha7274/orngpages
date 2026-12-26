import { Injectable, Logger } from '@nestjs/common';
import { attachedFilesBlock } from '../../attachments/attached-files';
import { TextAttachmentsService } from '../../attachments/text-attachments.service';
import { intentBlock } from '@repo/shared/app';
import {
  hasToolCall,
  isStepCount,
  streamText,
  toUIMessageStream,
  type ModelMessage,
  type StopCondition,
  type ToolSet,
} from 'ai';
import { costUsd } from '../../../ai/model-catalog';
import { CHARS_PER_TOKEN } from '../../../ai/estimate-tokens';
import { conversationHeaders, type ResolvedModel } from '../../../ai/model.factory';
import { cachesOnlyMarked, markInstructions, markLastMessage } from '../../../ai/prompt-cache';
import { cutOffUsage, type FinishedStepTokens } from '../usage-estimate';
import type { LlmError } from '../../../ai/types';
import { toLlmError, usageFromStep } from '../../../ai/usage-from-step';
import { isRecoverableToolError, repairToolCall } from '../../tools/tool-repair';
import { AppConfigService } from '../../../config/app-config.service';
import { AgentRunEntity, AgentSessionEntity } from '../../../database/entities';
import { type BuiltContext, CHAT_NOTES_HEADING } from '../../context/context-builder';
import { pruneToolResults } from '../../context/tool-result-pruner';
import { estimatePromptTokens, type BudgetThresholds } from '../../context/token-budget';
import { SteerInbox } from '../../runs/steer-inbox';
import {
  activeToolNames,
  holdsDetails,
  planData,
  type AgentWriter,
  type RunToolState,
  type ToolRunEnv,
  refillBudget,
} from '../../tools/ai-sdk-adapter';
import { callsSettled } from '../../tools/tool-calls';
import { hasExplicitPublishIntent } from '../../tools/approval-policy';
import { STEER_PREFIX, friendlyError } from '../guardrails';
import { createTextGuard } from '../response-hygiene';
import { NEEDS_NEXT_TURN, runtimeOf } from '../backend-needs';
import { asksForFeature } from '../lanes';
import { MAX_PLAN_STEPS } from '../planner';
import { agentFirstTextSeconds, agentFirstTokenSeconds } from '../../../observability/metrics';
import { sendable } from './shared';
import { RunUsage } from './usage';
import { RunRequirements } from './requirements';

/** AI-COST-PLAN Q1.2: a model call that streams nothing for this long is cut off. It's a silence limit, not a
 * length limit: writing a whole site in one call legitimately takes minutes. Runaway calls are caught by the
 * lane's tool-call cap, and the whole turn by the lane's time limit. */
export const STEP_IDLE_MS = 120_000;
/** EB9.1: while a tool waits for the owner's Supabase, the clock is looked at this often. */
const OUTSIDE_LOOK_MS = 5_000;

/** FOLLOW-THROUGH-PLAN T7.1: stream parts that come from the model, for its time to first token. */
export const MODEL_OUTPUT_PARTS = new Set([
  'text-start',
  'text-delta',
  'reasoning-start',
  'reasoning-delta',
  'tool-input-start',
  'tool-input-delta',
  'tool-call',
]);

/** What the stream's filter lets through of one text: the same guard, pushed whole. */
export function shownText(text: string): string {
  const guard = createTextGuard();
  return guard.push(text) + guard.flush();
}

/** Streamed reply text without code or leaked tool-call markup (the saved copy is cleaned the same way). */
export function guardStreamedText<T extends { type: string }>(): TransformStream<T, T> {
  const guards = new Map<string, ReturnType<typeof createTextGuard>>();
  return new TransformStream<T, T>({
    transform: (part, out) => {
      if (part.type === 'text-delta') {
        const delta = part as T & { id: string; text: string };
        let guard = guards.get(delta.id);
        if (!guard) {
          guard = createTextGuard();
          guards.set(delta.id, guard);
        }
        const text = guard.push(delta.text);
        if (text) {
          out.enqueue({ ...delta, text });
        }
        return;
      }
      if (part.type === 'text-end') {
        const id = (part as T & { id: string }).id;
        const rest = guards.get(id)?.flush();
        if (rest) {
          out.enqueue({ type: 'text-delta', id, text: rest } as unknown as T);
        }
        guards.delete(id);
      }
      out.enqueue(part);
    },
  });
}

/** PRODUCT-REVIEW §2.1: One pass of the tool loop on one model: streaming, steering, limits, cut-offs and usage. */
@Injectable()
export class RunStreamer {
  private readonly logger = new Logger(RunStreamer.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly steer: SteerInbox,
    private readonly requirements: RunRequirements,
    private readonly runUsage: RunUsage,
    private readonly textAttachments: TextAttachmentsService,
  ) {}

  async stream(params: {
    run: AgentRunEntity;
    session: AgentSessionEntity;
    resolved: ResolvedModel;
    built: BuiltContext;
    tools: ToolSet;
    env: ToolRunEnv;
    thresholds: BudgetThresholds;
    writer: AgentWriter;
    signal: AbortSignal;
    /** Keep the model's words out of the chat (the visual check decides what to say afterwards). Default: hidden
     * while a plan step is being worked on (CHAT-PANEL-PLAN CP3.6). */
    hideText?: boolean;
    /** CP2.1: model calls this pass may use (on top of the turn's budget). */
    maxSteps?: number;
    /** CP2.2: the summary call writes words only. */
    toolChoice?: 'none';
    /** BUILDER-ENHANCEMENTS EN14: the one-reply first build ends as soon as a write saves (its reply came before the
     * write). */
    stopAfterSave?: boolean;
  }): Promise<{
    /** Every step's words, a blank line between steps. */
    text: string;
    /** J8: the words written before the first tool call's results came back (a one-reply build's message). */
    openingText: string;
    error: LlmError | null;
    responseMessages: ModelMessage[];
    /** The whole exchange so far (sent + received), for a follow-up that keeps the cached prefix. */
    conversation: ModelMessage[];
  }> {
    const { run, session, resolved, built, tools, env, thresholds, writer, signal } = params;
    const state: RunToolState = env.state;
    // Q1.2: the turn has one step budget; this call gets whatever retries and nudges haven't used.
    const maxSteps = Math.min(
      state.maxSteps - state.stepsUsed,
      params.maxSteps ?? Number.POSITIVE_INFINITY,
    );
    // The model's words show as they're written, app projects included: hiding every reply on an app project left
    // the owner with fixed status lines only (Kindred, 2026-10-16). What's still untested is said once, after it. A
    // planned build ends with its own summary, so the fix passes after its steps (the store check, the page check) stay
    // quiet too: their "Now the home page…" opened every golden run's reply (2026-10-24).
    const hideText = params.hideText ?? (state.activeStep !== null || state.planDriven);
    const awaitingApproval: StopCondition<ToolSet> = () => state.pendingApproval !== null;
    const cutOff: StopCondition<ToolSet> = () =>
      state.cutOff !== null || state.switchToBuild !== null;
    // PRICING-PLAN P2.3: the next call wouldn't fit what the run holds. BQ0.4: a run paid from the balance holds more
    // first, and stops only when the balance is gone (`cutOff: 'credits'`).
    const overBudget: StopCondition<ToolSet> = async () => !(await refillBudget(state));
    const changesBefore = state.changeSetIds.length;
    const saved: StopCondition<ToolSet> = () =>
      Boolean(params.stopAfterSave) &&
      state.changeSetIds.length > changesBefore &&
      !state.failedEdit &&
      // A save that held a file back (J2) isn't done: the next step fixes that file.
      !state.notSaved;
    let streamError: LlmError | null = null;
    let firstOutputSeen = env.state.usedTools;
    // AGENT-QUALITY-PLAN AQ3.1: what the latest step was sent (steered messages and any trimming included), so the
    // exchange can be continued exactly: that, plus what the model answered from that step on.
    let transcript: readonly ModelMessage[] = built.messages;
    let transcriptStep = 0;
    // Q1.2: a step that runs too long or makes too many calls is cut off (a model stuck emitting the same call
    // thousands of times otherwise streams, and bills, until the worker dies).
    const guard = new AbortController();
    const stop = (reason: NonNullable<RunToolState['cutOff']>) => {
      state.cutOff ??= reason;
      guard.abort();
    };
    let stepTimer: NodeJS.Timeout | undefined;
    /** Re-armed on every chunk: fires after `STEP_IDLE_MS` of silence, or when the turn's time is up. */
    const armStepTimer = () => {
      clearTimeout(stepTimer);
      const turnLeft = state.deadline - Date.now();
      stepTimer = setTimeout(
        () => {
          const turnOver = turnLeft <= STEP_IDLE_MS;
          // A tool at work (an import, a browser check, SQL) sends nothing either: only the model's silence counts.
          // EB9.1: time a tool spent waiting for the owner's Supabase was given back to the turn.
          if (
            state.outsideCalls > 0 ||
            (state.openCalls.size > 0 && !turnOver) ||
            (turnOver && Date.now() < state.deadline)
          )
            armStepTimer();
          else stop(turnOver ? 'turn_time' : 'step_time');
        },
        Math.max(state.outsideCalls > 0 ? OUTSIDE_LOOK_MS : 0, Math.min(STEP_IDLE_MS, turnLeft)),
      );
    };
    // Q1.4: what the open step has sent and produced so far, so a step that never finishes is still counted.
    // FOLLOW-THROUGH-PLAN T7.1: and when it started and when its first chunk came, so a slow host shows.
    let open = {
      inputTokens: 0,
      outputChars: 0,
      calls: 0,
      finished: true,
      startedAt: Date.now(),
      firstChunkAt: null as number | null,
    };
    /** The last step that reported its usage: calibrates the estimate for a step that's cut off after it. */
    let lastFinished: FinishedStepTokens | null = null;
    const startStep = (messages: ModelMessage[]) => {
      open = {
        inputTokens: estimatePromptTokens([...built.instructions, ...messages]),
        outputChars: 0,
        calls: 0,
        finished: false,
        startedAt: Date.now(),
        firstChunkAt: null,
      };
      armStepTimer();
    };
    startStep(built.messages);

    const cache = cachesOnlyMarked(resolved.modelId);
    const result = streamText({
      model: resolved.model,
      instructions: cache
        ? markInstructions(
            built.instructions,
            (message) =>
              typeof message.content !== 'string' ||
              !message.content.startsWith(CHAT_NOTES_HEADING),
          )
        : built.instructions,
      messages: cache ? markLastMessage(built.messages) : built.messages,
      tools,
      maxOutputTokens: resolved.maxOutputTokens,
      providerOptions: resolved.providerOptions,
      maxRetries: resolved.maxRetries,
      // AGENT-QUALITY-PLAN AQ2.1: the model maker's sampling (GLM 5.3: temperature 1, top_p 0.95) on every host.
      temperature: resolved.temperature,
      topP: resolved.topP,
      ...(params.toolChoice ? { toolChoice: params.toolChoice } : {}),
      // Q1.5: the conversation id keeps every call of a chat on the provider's same prompt cache.
      headers: conversationHeaders(session.id),
      abortSignal: AbortSignal.any([signal, guard.signal]),
      stopWhen: [
        isStepCount(Math.max(maxSteps, 1)),
        hasToolCall('present_options'),
        // PQ1.11: a first or planned build keeps going; the form is shown when it ends.
        (options) => !holdsDetails(state) && hasToolCall('request_details')(options),
        hasToolCall('request_secret'),
        // EB9.3: a tool asked the owner something only they decide (`OwnerAsk.stops`).
        () => state.presentedOptions,
        awaitingApproval,
        cutOff,
        overBudget,
        saved,
      ],
      // R3.2: a wrong tool name is corrected, or turned into the hand-off to the build lane, instead of failing.
      repairToolCall: ({ toolCall, error }) =>
        Promise.resolve(repairToolCall(toolCall, error, Object.keys(tools))),
      prepareStep: async ({ messages, stepNumber }) => {
        if (stepNumber > 0) {
          startStep(messages);
        } else if (!(await refillBudget(state)) && state.cutOff === 'credits') {
          // BQ0.4: a new pass (a nudge, a fix) first holds enough for its call; with the balance gone it doesn't start
          // (and isn't billed: nothing was sent).
          open.finished = true;
          guard.abort();
        }
        let next: ModelMessage[] = messages;
        let changed = false;
        // (a) steering: fold in anything the owner added since the last step (§7.4)
        const steered = await this.steer.drain(run.id);
        if (steered.length > 0) {
          // The owner's message joins the reply here, where the AI took it in (it waited above the box until now).
          for (const item of steered) {
            writer.write({
              type: 'data-steer',
              id: item.messageId,
              data: { messageId: item.messageId, text: item.text },
            });
          }
          // CHAT-ATTACHMENTS-PLAN FA5.1: the inbox carries only the text; a steered message's files join it here.
          const steeredFiles = await Promise.all(
            steered.map((item) => this.textAttachments.forMessage(item.messageId)),
          );
          next = [
            ...next,
            ...steered.map((item, index): ModelMessage => {
              const files = attachedFilesBlock(steeredFiles[index] ?? []);
              return {
                role: 'user',
                content: `${STEER_PREFIX} ${item.text}${files ? `\n\n${files}` : ''}`.trim(),
              };
            }),
          ];
          changed = true;
          const steeredText = steered.map((m) => m.text).join('\n');
          await env.assessRequest?.(steeredText);
          const blocked = await this.requirements.guardRequestedBehavior(
            env.context.project,
            steeredText,
            state,
            writer,
          );
          if (blocked) return { messages: next, activeTools: [], toolChoice: 'none' as const };
          // EN15: the requirements again only when the steered words could have changed them.
          if (env.context.project.intakeAnswers.intent && asksForFeature(steeredText))
            next.push({
              role: 'user',
              content: intentBlock(
                env.context.project.intakeAnswers.intent,
                runtimeOf(tools, this.config.get('core').INTERACTIVE_APPS_ENABLED),
              ),
            });
          // EB9.4: their Supabase is set up as a turn starts, so what a message adds that needs one waits for the next.
          if (
            !('get_backend' in tools) &&
            (await this.requirements.waitsForSupabase(env.context.project))
          )
            next.push({ role: 'user', content: NEEDS_NEXT_TURN });
          // FOLLOW-THROUGH-PLAN T2.5: a message added mid-run joins the owner's checklist.
          if (state.requestList && state.plan) {
            const added = steered.map((item, index) => ({
              id: `s${state.plan!.length + index + 1}`,
              title: item.text.trim().slice(0, 80) || 'Added request',
              status: 'pending' as const,
            }));
            state.plan = [...state.plan, ...added].slice(0, MAX_PLAN_STEPS);
            for (const item of added) {
              state.requestLanes.set(item.id, state.lane === 'build' ? 'build' : 'quick');
            }
            writer.write({ type: 'data-plan', id: 'plan', data: planData(state) });
          }
          const texts = steered.map((item) => item.text);
          if (hasExplicitPublishIntent(texts)) {
            env.explicitPublishIntent = true;
          }
        }
        // (b) Q1.5: history is only trimmed mid-turn when it would otherwise not fit. Rewriting earlier messages
        // breaks xAI's cached prefix, which costs more than the trim saves; compaction happens between turns.
        const tokens = estimatePromptTokens([...built.instructions, ...next]);
        if (tokens > thresholds.budget) {
          // CHAT-BUILDER-PLAN Y7.5: rare, and it drops what the model just did, so it's logged.
          this.logger.warn(
            `agent.context.pruned runId=${run.id} lane=${state.lane} tokens=${tokens} budget=${thresholds.budget}`,
          );
          next = pruneToolResults(next, 1);
          changed = true;
        }
        transcript = next;
        transcriptStep = stepNumber;
        // BUILDER-ENHANCEMENTS J3: the last allowed step keeps the same tools and tool choice as every other step. Forcing
        // it to words (`toolChoice: 'none'`) changed the request's start on hosts that then leave the tool list out, so
        // the whole cached prompt was paid again, and it left an app's build unable to add its records after a late
        // save (the dating app, 2026-11-09). The step count ends the loop; what's left is said by the closing lines.
        const activeTools = activeToolNames(Object.keys(tools), state);
        const limitedTools = activeTools.length !== Object.keys(tools).length;
        // Each step moves the cache mark to its newest message, so it reads the step before it from the cache.
        const sent =
          changed || (cache && stepNumber > 0) ? (cache ? markLastMessage(next) : next) : null;
        if (!sent && !limitedTools) {
          return undefined;
        }
        return {
          ...(sent ? { messages: sent } : {}),
          ...(limitedTools ? { activeTools } : {}),
        };
      },
      onChunk: ({ chunk }) => {
        armStepTimer();
        // T7.1: the first thing the model sent, reasoning included (not the SDK's own `start-step` marker).
        if (open.firstChunkAt === null && MODEL_OUTPUT_PARTS.has(chunk.type)) {
          open.firstChunkAt = Date.now();
          agentFirstTokenSeconds.observe(
            { lane: state.lane ?? 'unknown' },
            (open.firstChunkAt - open.startedAt) / 1000,
          );
        }
        // A10.7: time from Send (the run was created) to the first thing the owner sees.
        if (!firstOutputSeen && (chunk.type === 'text-delta' || chunk.type === 'tool-call')) {
          firstOutputSeen = true;
          agentFirstTextSeconds.observe((Date.now() - run.queuedAt.getTime()) / 1000);
        }
        if (chunk.type === 'text-delta') {
          open.outputChars += chunk.text.length;
        } else if (chunk.type === 'tool-call') {
          open.outputChars += JSON.stringify(chunk.input ?? '').length + chunk.toolName.length;
          open.calls += 1;
          if (open.calls > state.maxCallsPerStep) {
            stop('step_calls');
          }
        }
        if (state.cutOff) {
          guard.abort();
        }
      },
      onStepFinish: async (step) => {
        open.finished = true;
        clearTimeout(stepTimer);
        state.stepsUsed += 1;
        const usage = usageFromStep(step, resolved.modelId);
        lastFinished = { estimated: open.inputTokens, actual: usage.inputTokens };
        // FOLLOW-THROUGH-PLAN T7.1 / CHAT-BUILDER-PLAN Y1.1: timing, reasoning, the host that served the call and
        // the tool errors, per step.
        const openrouter = step.providerMetadata?.openrouter as
          { provider?: unknown; usage?: { cost?: unknown } } | undefined;
        const host = typeof openrouter?.provider === 'string' ? openrouter.provider : '-';
        const billedUsd =
          typeof openrouter?.usage?.cost === 'number' ? openrouter.usage.cost : null;
        const reasoning =
          (step.usage as { outputTokenDetails?: { reasoningTokens?: number } }).outputTokenDetails
            ?.reasoningTokens ?? 0;
        const failedTools = step.toolResults
          .map((toolResult) => ({
            name: toolResult.toolName,
            output: toolResult.output as { ok?: unknown; error?: { code?: string } } | undefined,
          }))
          .filter((toolResult) => toolResult.output?.ok === false)
          .map((toolResult) => `${toolResult.name}:${toolResult.output?.error?.code ?? 'ERROR'}`);
        const ttft = open.firstChunkAt === null ? -1 : open.firstChunkAt - open.startedAt;
        const stepMs = Date.now() - open.startedAt;
        this.logger.log(
          `agent.run.step runId=${run.id} lane=${state.lane} finish=${step.finishReason} tools=${step.toolCalls.map((call) => call.toolName).join(',') || '-'} failed=${failedTools.join(',') || '-'} inputTokens=${usage.inputTokens} outputTokens=${usage.outputTokens} reasoningTokens=${reasoning} ttftMs=${ttft} ms=${stepMs} host=${host} costUsd=${usage.costUsd.toFixed(6)}`,
        );
        if (step.finishReason === 'length') {
          // Y7.5: the call hit its output cap; a tool call cut off midway is invalid and costs a retry.
          this.logger.warn(
            `agent.run.output_cap runId=${run.id} lane=${state.lane} cap=${resolved.maxOutputTokens}`,
          );
        }
        state.costUsd += usage.costUsd;
        state.priciestCallUsd = Math.max(state.priciestCallUsd, usage.costUsd);
        await this.runUsage.record(run, session, resolved.modelId, usage, {
          lane: state.lane,
          ms: stepMs,
          ttftMs: ttft < 0 ? null : ttft,
          host: host === '-' ? null : host,
          billedUsd,
        });
      },
      onError: ({ error }) => {
        streamError = toLlmError(error);
      },
    });

    const TEXT_PARTS = new Set(['text-start', 'text-delta', 'text-end']);
    writer.merge(
      toUIMessageStream({
        stream: hideText
          ? result.stream.pipeThrough(
              new TransformStream({
                transform: (part, out) => {
                  if (!TEXT_PARTS.has(part.type)) {
                    out.enqueue(part);
                  }
                },
              }),
            )
          : result.stream.pipeThrough(guardStreamedText()),
        tools,
        sendStart: false,
        sendFinish: false,
        sendReasoning: false,
        onError: (error) => {
          // Also called for a tool call the model got wrong. The SDK sends that back to the model as the call's
          // result and carries on, so it must not fail the run (R3.2).
          if (isRecoverableToolError(error)) {
            this.logger.warn(
              `agent.tool_call_invalid runId=${run.id} ${error instanceof Error ? error.message.slice(0, 200) : ''}`,
            );
            return error instanceof Error ? error.message : 'That tool call was invalid.';
          }
          streamError ??= toLlmError(error);
          return friendlyError(streamError.code);
        },
      }),
    );
    let text = '';
    let openingText = '';
    let responseMessages: ModelMessage[] = [];
    let conversation: ModelMessage[] = [...transcript];
    try {
      // `result.text` is only the last step's text; a reply often lands in an earlier step, before a final
      // tool call such as `update_plan`.
      const steps = await result.steps;
      // The text as the owner saw it (the same filter as the stream): GLM writing a tool call as text when it may not
      // call one left a summary that showed nothing but counted as a reply, so no fallback was written (2026-10-23).
      // J8: each step's words are their own paragraph (joined with nothing, a repair step's "I'm fixing that now." ran
      // straight into the next: "now.The drafted pages...").
      const texts = steps.map((step) => shownText(step.text).trim());
      text = texts.filter(Boolean).join('\n\n');
      // J8: the words written up to the first tool call, the message a one-reply build writes before its files.
      const firstCall = steps.findIndex((step) => step.toolCalls.length > 0);
      openingText = texts
        .slice(0, firstCall < 0 ? texts.length : firstCall + 1)
        .filter(Boolean)
        .join('\n\n');
      // Every step's messages: `result.response.messages` only holds the last step's (AI SDK v7).
      responseMessages = steps.flatMap((step) => step.response.messages);
      conversation = sendable([
        ...transcript,
        ...steps.slice(transcriptStep).flatMap((step) => step.response.messages),
      ]);
    } catch (error) {
      if (!signal.aborted && !guard.signal.aborted) {
        streamError ??= toLlmError(error);
      }
    } finally {
      clearTimeout(stepTimer);
    }
    await callsSettled(state);
    if (!open.finished) {
      // Q1.4: the provider bills a call that was cut off or failed midway, but reports no usage for it. Record an
      // estimate so our numbers never undercount, calibrated by the step before it when there is one (CB21).
      state.stepsUsed += 1;
      const outputTokens = Math.ceil(open.outputChars / CHARS_PER_TOKEN);
      const estimate = cutOffUsage(open.inputTokens, outputTokens, lastFinished);
      const estimatedCost = costUsd(resolved.modelId, estimate);
      state.costUsd += estimatedCost;
      state.priciestCallUsd = Math.max(state.priciestCallUsd, estimatedCost);
      await this.runUsage
        .record(run, session, resolved.modelId, {
          ...estimate,
          costUsd: costUsd(resolved.modelId, estimate),
        })
        .catch((error: unknown) =>
          this.logger.warn(`agent.usage_estimate_failed runId=${run.id} ${String(error)}`),
        );
    }
    const stopped = signal.aborted || guard.signal.aborted;
    return {
      text,
      openingText,
      error: stopped ? null : streamError,
      responseMessages,
      conversation,
    };
  }
}
