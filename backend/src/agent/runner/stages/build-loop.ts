import { Injectable, Logger } from '@nestjs/common';
import type { AgentUIMessage } from '@repo/shared/agent';
import { type ModelMessage, type ToolSet } from 'ai';
import { inputBudget } from '../../../ai/model-catalog';
import type { HostPins } from '../../../ai/host-pins';
import { ModelFactory, type ResolvedModel } from '../../../ai/model.factory';
import type { LlmError } from '../../../ai/types';
import type { AgentTool } from '../../../chat/tools/agent-tool.interface';
import { AppConfigService } from '../../../config/app-config.service';
import { AgentRunEntity, AgentSessionEntity, ProjectEntity } from '../../../database/entities';
import { type BuiltContext } from '../../context/context-builder';
import { shouldCompact, type BudgetThresholds } from '../../context/token-budget';
import {
  mergePlan,
  NEW_PAGES_NEED_BUILD,
  planData,
  toAiSdkTools,
  type AgentWriter,
  type RunToolState,
  type ToolRunEnv,
  withinCostBudget,
} from '../../tools/ai-sdk-adapter';
import {
  ADMITS_FAILURE_RE,
  CHANGE_CLAIM_RE,
  followThroughNudge,
  type FollowThroughReason,
  isChangeRequest,
  planContinueNudge,
} from '../guardrails';
import { CHAT_STEP_ALLOWANCE_MS, LANES, laneTools, type Lane } from '../lanes';
import { FIRST_BUILD_POLICY } from '../first-build-policy';
import { canContinue, type LanePass, hasBudget, pendingItems } from './shared';
import {
  checkIdOf,
  setPlanStatus,
  PLANNED_CHANGE_STEPS,
  PLANNED_CHANGE_TIMEOUT_MS,
  PLANNED_CHANGE_PASSES,
} from './plan';
import { RunContext } from './context';
import { RunStreamer } from './stream';

/** PRODUCT-REVIEW §2.1, the build loop stage: one pass of the turn in its lane (context, the tool loop, quiet
 * retries), the nudges when it said a change it didn't make, a planned change's passes over its checklist, and a new
 * project's one-reply first build (EN14). What's still wrong afterwards is the finish pass's (`finish.ts`). The runner
 * hands it the turn and gets back the failure and the reply text it ends with. */

/** Model calls per run when the model returns nothing at all (the first try plus quiet retries). */
const MAX_ATTEMPTS = 3;
/** A turn that used all its steps (reading, usually) without doing what the owner asked gets this many more, once,
 * for its follow-through nudge, within its time and cost budget. Without it the turn ended silently. */
const FOLLOW_THROUGH_GRACE_STEPS = 2;
/** BUILDER-ENHANCEMENTS EN14: the tools of a new project's one-reply first build: one write and a repair (the owner's
 * facts form is made by code from the brief, EN15). A store adds `add_records` (its catalog came from code; the finish
 * pass may fill a short one), an app its journeys (its sample data is a file of the write, J4). A short, fixed list keeps the prompt small and its
 * prefix cached for the finish pass. */
export function firstBuildTools(
  kind: 'website' | 'store' | 'app' | 'mixed',
  appTools: boolean,
  /** K1: an app on sample data: screens and seed only, nothing to test journeys against yet (no access rules). */
  sample = false,
) {
  return [
    'write_files',
    'edit_files',
    // J4: an app's sample data rides in its write (`app/seed.json`); only a store keeps add_records (its catalog).
    ...(appTools && (kind === 'store' || kind === 'mixed') ? ['add_records'] : []),
    ...(appTools && !sample && (kind === 'app' || kind === 'mixed') ? ['verify_project'] : []),
  ];
}

/** What the build loop reads of the turn. `state`, `env` and `writer` are shared with the runner and the tools. */
export interface LaneTurn {
  run: AgentRunEntity;
  session: AgentSessionEntity;
  project: ProjectEntity;
  history: AgentUIMessage[];
  trigger: AgentUIMessage | null;
  triggerText: string;
  notes: string[];
  toolList: readonly AgentTool[];
  /** EN15: the app tools are on: an account with app features whose project has data or asks for it. */
  appTools: boolean;
  /** EB9.4: what those tools and the prompt work on (`laneTools`). */
  ownData: boolean;
  supabase: boolean;
  lane: Lane;
  /** A question in the chat lane: answered, never nudged into an edit. */
  question: boolean;
  resolved: ResolvedModel;
  /** The planner's checklist drives this build. */
  plannedBuild: boolean;
  /** An app tests itself (verify_project), so its plan's check step is the model's. */
  testsApp: boolean;
  state: RunToolState;
  env: ToolRunEnv;
  writer: AgentWriter;
  signal: AbortSignal;
  onRequest: () => void;
  canResend: () => boolean;
  /** BUILDER-ENHANCEMENTS EN12: the run's host pins, for the fallback models this loop creates. */
  hosts?: HostPins;
}

/** What the build loop changes and the runner reads after it. */
export interface LoopOut {
  failure: LlmError | null;
  finalText: string;
}

/** A failure on the provider's side, not the request's: another model may well get through. */
export function providerFault(error: LlmError): boolean {
  return (
    error.code === 'PROVIDER_UNAVAILABLE' ||
    error.code === 'TIMEOUT' ||
    (error.code === 'UNKNOWN' &&
      /upstream|internal ?server ?error|overloaded|repeating|failed to process successful response/i.test(
        error.message,
      ))
  );
}

@Injectable()
export class RunBuildLoop {
  private readonly logger = new Logger(RunBuildLoop.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly models: ModelFactory,
    private readonly context: RunContext,
    private readonly streamer: RunStreamer,
  ) {}

  /**
   * BUILDER-ENHANCEMENTS EN14: a new project's first build in one reply, the way bolt.diy builds: a small prompt, the
   * files as the design pack and the store setup left them, and a short tool list. The model writes its message to the
   * owner, then every file in one `write_files`; the call ends once that saves. A refused write gets one repair on the
   * same, cached conversation (the refused files are kept as a draft). An app also adds its test data and tests its
   * journeys. The reply is held until the checks and the finish pass are done (D4: no summary call).
   */
  async runFirstBuild(
    turn: LaneTurn,
    out: LoopOut,
    kind: 'website' | 'store' | 'app' | 'mixed',
    /** K1/K2: an app on sample data: one write of screens and seed, done once it saves (no journeys to test). */
    sample = false,
  ): Promise<LanePass> {
    const aiConfig = this.config.get('ai');
    const { run, session, project, history, trigger, notes, toolList, appTools, resolved } = turn;
    const { state, env, writer, signal } = turn;
    const app = kind === 'app' || kind === 'mixed';
    state.deadline = Date.now() + FIRST_BUILD_POLICY.timeoutMs;
    state.maxCallsPerStep = LANES.build.maxCallsPerStep;
    state.maxSteps = app ? FIRST_BUILD_POLICY.appReplySteps : FIRST_BUILD_POLICY.replySteps;
    state.stepsUsed = 0;
    state.lane = 'build';
    state.autoSwitch = false;
    const names = firstBuildTools(kind, appTools, sample);
    const tools = toAiSdkTools(
      toolList.filter((tool) => names.includes(tool.name)),
      env,
    );
    const thresholds: BudgetThresholds = {
      budget: inputBudget(
        resolved.modelId,
        aiConfig.AI_MAX_INPUT_TOKENS_BUILD,
        aiConfig.AI_CONTEXT_WINDOW_OVERRIDE,
      ),
      compactAt: aiConfig.AI_COMPACT_AT,
    };
    const built = await this.context.buildContext(
      'build',
      project,
      session,
      history,
      trigger,
      notes,
      run,
      tools,
      resolved,
      thresholds.budget,
      true,
    );
    // The owner's checklist shows the work under way; code ticks it once the write saves (`setPlanStatus`).
    const first = state.plan?.find((item) => item.status === 'pending');
    if (first) {
      setPlanStatus(state, writer, first.id, 'in_progress');
    }
    const call = (model: ResolvedModel) =>
      this.streamer.stream({
        run,
        session,
        resolved: model,
        built,
        tools,
        env,
        thresholds,
        writer,
        signal,
        hideText: true,
        stopAfterSave: !app || sample,
      });
    let result = await call(resolved);
    // The provider failed before anything was written: once more on the fallback model, from the same start.
    if (result.error && !state.mutationHappened && providerFault(result.error)) {
      const fallback = this.models.createFallback('build', {
        onRequest: turn.onRequest,
        canResend: turn.canResend,
        hosts: turn.hosts,
      });
      if (fallback) {
        this.logger.warn(
          `agent.fallback runId=${run.id} reason=${result.error.code} from=${resolved.modelId} to=${fallback.modelId}`,
        );
        result = await call(fallback);
      }
    }
    out.failure = result.error;
    // J8: the reply is the message written before the files; a repair step's narration ("Aligning the schema", "the
    // blocker is clear") is for the model, never the owner.
    out.finalText = result.openingText;
    return { tools, thresholds, built, conversation: result.conversation };
  }

  /** One pass of the turn in the current lane: context, the tool loop, quiet retries and nudges. */
  async runLane(turn: LaneTurn, out: LoopOut): Promise<LanePass> {
    const aiConfig = this.config.get('ai');
    const {
      run,
      session,
      project,
      history,
      trigger,
      triggerText,
      notes,
      toolList,
      lane,
      resolved,
      plannedBuild,
      state,
      env,
      writer,
      signal,
      onRequest,
      canResend,
      hosts,
    } = turn;

    const laneConfig = LANES[lane];
    // Each lane gets its own time; a switch to the build lane starts the clock again.
    const planned = plannedBuild && lane === 'build';
    state.deadline =
      Date.now() +
      (state.firstBuild
        ? FIRST_BUILD_POLICY.timeoutMs
        : planned
          ? PLANNED_CHANGE_TIMEOUT_MS
          : laneConfig.turnTimeoutMs);
    state.maxCallsPerStep = laneConfig.maxCallsPerStep;
    // MVP first builds share one bounded call budget across plan passes and repairs. Like a planned change it
    // has its own budget: AI_MAX_STEPS (16) is the cap for ordinary turns.
    state.maxSteps = state.firstBuild
      ? FIRST_BUILD_POLICY.maxSteps
      : planned
        ? PLANNED_CHANGE_STEPS
        : Math.min(aiConfig.AI_MAX_STEPS, laneConfig.maxSteps);
    state.stepsUsed = 0;
    state.lane = lane;
    state.autoSwitch = aiConfig.AI_AUTO_SWITCH && lane === 'quick';
    let graceGiven = false;
    /** Room for a nudge: the lane's own budget, or once the follow-through grace (`FOLLOW_THROUGH_GRACE_STEPS`). */
    const canNudge = (): boolean => {
      if (hasBudget(state)) {
        return true;
      }
      if (state.firstBuild || graceGiven || !withinCostBudget(state)) {
        return false;
      }
      graceGiven = true;
      state.maxSteps = state.stepsUsed + FOLLOW_THROUGH_GRACE_STEPS;
      state.deadline = Math.max(
        state.deadline,
        Date.now() + FOLLOW_THROUGH_GRACE_STEPS * CHAT_STEP_ALLOWANCE_MS,
      );
      this.logger.warn(`agent.run.follow_through_grace runId=${run.id} lane=${lane}`);
      return true;
    };
    const thresholds: BudgetThresholds = {
      budget: inputBudget(
        resolved.modelId,
        lane === 'build' ? aiConfig.AI_MAX_INPUT_TOKENS_BUILD : aiConfig.AI_MAX_INPUT_TOKENS,
        aiConfig.AI_CONTEXT_WINDOW_OVERRIDE,
      ),
      compactAt: aiConfig.AI_COMPACT_AT,
    };
    const offered = laneTools(lane, turn);
    const tools = toAiSdkTools(
      toolList.filter((tool) => offered.has(tool.name)),
      env,
    );

    let built = await this.context.buildContext(
      lane,
      project,
      session,
      history,
      trigger,
      notes,
      run,
      tools,
      resolved,
      thresholds.budget,
    );
    // The context this run starts with. (The previous run's last call isn't a measure of it: that includes
    // everything that run did along the way, and compacted the chat before nearly every turn.)
    if (shouldCompact(built.estimatedTokens, thresholds)) {
      built = await this.context.compactBeforeRun(
        lane,
        project,
        session,
        history,
        trigger,
        notes,
        run,
        tools,
        resolved,
        built,
        thresholds,
        writer,
      );
    }

    if (planned && state.plan) {
      return this.runPlannedBuild(turn, out, built, tools, thresholds);
    }

    let lastConversation: ModelMessage[] = built.messages;
    // R3.3: a model that came back empty once gets a retry on the lane's fallback model.
    let attemptModel = resolved;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop -- a retry only happens after the first attempt returned nothing
      const result = await this.streamer.stream({
        run,
        session,
        resolved: attemptModel,
        built,
        tools,
        env,
        thresholds,
        writer,
        signal: signal,
      });
      if (result.error) {
        out.failure = result.error;
        break;
      }
      lastConversation = result.conversation;
      out.finalText = result.text;
      const nothingAtAll = !out.finalText.trim() && !state.usedTools;
      if (
        nothingAtAll &&
        attempt < MAX_ATTEMPTS - 1 &&
        !signal.aborted &&
        !state.cutOff &&
        hasBudget(state)
      ) {
        // Some models occasionally return nothing at all (Gemini: a step that finishes as `other` with no
        // content). A quiet retry usually gets a real answer, on the fallback model when there is one.
        const fallback =
          attemptModel === resolved
            ? this.models.createFallback(LANES[lane].model, { onRequest, canResend, hosts })
            : null;
        if (fallback) {
          this.logger.warn(
            `agent.fallback runId=${run.id} reason=empty from=${resolved.modelId} to=${fallback.modelId}`,
          );
          attemptModel = fallback;
        }
        continue;
      }
      break;
    }
    const pass: LanePass = { tools, thresholds, built, conversation: lastConversation };
    if (state.switchToBuild || (lane === 'quick' && turn.question)) {
      // A switch restarts in the build lane; a question is answered, it isn't nudged into an edit.
      return pass;
    }

    // EN15: one follow-through nudge a turn, when the owner asked for a change and none went through: the reply claims
    // one no tool made, an edit was refused and it gave up, or it asked or announced instead of acting (v4 prompt: act
    // first). Not when it's waiting on an approval card, offered options, says plainly it can't be done, or hit a file
    // the owner locked (asking them to unlock it is the right answer, CE1.13.8).
    // A refused edit it gave up on ("I couldn't find that text") is retried even when the reply owns up to it.
    const reason = (text: string): FollowThroughReason | null => {
      if (state.changeSucceeded || state.pendingApproval) {
        return null;
      }
      const admits = ADMITS_FAILURE_RE.test(text);
      if (CHANGE_CLAIM_RE.test(text) && !admits) {
        return 'claimed';
      }
      if (state.failedEdits > 0) {
        return 'failed';
      }
      return !admits &&
        !state.presentedOptions &&
        state.lockedRefusals === 0 &&
        isChangeRequest(triggerText)
        ? 'asked'
        : null;
    };
    const why = reason(out.finalText);
    if (!out.failure && !state.cutOff && why && canNudge()) {
      await this.followThrough(turn, out, pass, built, tools, thresholds, why);
      // FOLLOW-THROUGH-PLAN T1.2: still only words in the chat lane: the turn hands over when the job needs build
      // tools, or ends honestly at the chat price (never a pricier lane for a slip the chat lane can fix itself).
      if (
        lane === 'quick' &&
        reason(out.finalText) === 'asked' &&
        state.autoSwitch &&
        state.needsBuildTools
      ) {
        state.switchToBuild = NEW_PAGES_NEED_BUILD;
      }
    }
    if (!out.failure && !state.cutOff && !state.pendingApproval && !state.presentedOptions) {
      this.handOverOpenItems(turn);
    }
    return pass;
  }

  /**
   * BUILD-DEPTH-PLAN BD1.3 / AGENT-QUALITY-PLAN AQ3.2: a planned build works through its whole checklist as one
   * piece of work, the way GLM is meant to be used (high-level goals; it orders the sub-tasks and batches the
   * calls). It ticks each step with `update_plan` as the changes land; the runner keeps the step being worked
   * on in progress (the owner sees the work move) and its change rows under it. A pass that stops with steps
   * left is told what's left and carries on, for as long as it keeps making progress. The model's words stay
   * hidden: the summary comes after the check, which is the runner's own (CP2.2).
   */
  private async runPlannedBuild(
    turn: LaneTurn,
    out: LoopOut,
    built: BuiltContext,
    allTools: ToolSet,
    thresholds: BudgetThresholds,
  ): Promise<LanePass> {
    const { run, session, resolved, state, env, writer, signal } = turn;
    const tools = allTools;
    const pass: LanePass = { tools, thresholds, built, conversation: built.messages };
    let model = resolved;
    // An app's test step is worked and ticked like any other; the runner still reopens it below when
    // verify_project hasn't passed for this code version.
    const checkId = turn.testsApp ? null : checkIdOf(state.plan ?? []);
    state.planDriven = true;
    state.checkItemId = checkId;
    // The first step shows as in progress from the start.
    state.plan = mergePlan(state, []);
    writer.write({ type: 'data-plan', id: 'plan', data: planData(state) });
    const left = () =>
      (state.plan ?? []).filter(
        (item) =>
          item.id !== checkId && (item.status === 'pending' || item.status === 'in_progress'),
      );
    const done = () => (state.plan ?? []).filter((item) => item.status === 'done').length;
    for (let round = 0; round < PLANNED_CHANGE_PASSES; round += 1) {
      const open = left();
      if (
        (round > 0 && open.length === 0) ||
        out.failure ||
        signal.aborted ||
        state.cutOff ||
        state.pendingApproval ||
        state.presentedOptions ||
        // eslint-disable-next-line no-await-in-loop -- holds more of the balance only when a round needs it
        !(await canContinue(state))
      ) {
        break;
      }
      const changesBefore = state.changeSetIds.length;
      const doneBefore = done();
      if (round > 0) {
        this.logger.warn(
          `agent.run.plan_continue runId=${run.id} round=${round} left=${open.length}`,
        );
      }
      // eslint-disable-next-line no-await-in-loop -- each pass carries on from the one before
      const result = await this.streamer.stream({
        run,
        session,
        resolved: model,
        built: {
          ...built,
          messages:
            round === 0
              ? pass.conversation
              : [
                  ...pass.conversation,
                  {
                    role: 'user',
                    content: planContinueNudge(open.map(({ id, title }) => ({ id, title }))),
                  },
                ],
        },
        tools,
        env,
        thresholds,
        writer,
        signal: signal,
        hideText: true,
      });
      if (result.responseMessages.length > 0) {
        pass.conversation = result.conversation;
      }
      // The provider failed mid-build (the US candle shop's golden run, 2026-10-23: "The model is repeating the same
      // chunk", after the store was on): the work so far is kept and the build carries on, on the fallback model.
      const fallback =
        result.error && model === resolved && providerFault(result.error)
          ? this.models.createFallback(LANES[turn.lane].model, {
              onRequest: turn.onRequest,
              canResend: turn.canResend,
              hosts: turn.hosts,
            })
          : null;
      if (fallback) {
        this.logger.warn(
          `agent.fallback runId=${run.id} reason=${result.error!.code} from=${resolved.modelId} to=${fallback.modelId}`,
        );
        model = fallback;
        continue;
      }
      out.failure = result.error;
      // Stuck: a pass that neither changed the project nor ticked a step won't do better next time.
      if (state.changeSetIds.length === changesBefore && done() === doneBefore && round > 0) {
        break;
      }
    }
    state.activeStep = null;
    // The remaining work is the runner's: the check step shows as in progress while it runs.
    const checkItem = (state.plan ?? []).find((item) => item.id === checkId);
    if (
      checkItem &&
      checkItem.status === 'pending' &&
      left().length === 0 &&
      !out.failure &&
      !state.cutOff
    ) {
      setPlanStatus(state, writer, checkItem.id, 'in_progress');
      state.activeStep = checkItem.id;
    }
    return pass;
  }

  /** EN15: the turn's one follow-through nudge, continuing its real exchange (AQ3.4: its tool calls, their errors with
   * the file as it is now, the model's reasoning). */
  private async followThrough(
    turn: LaneTurn,
    out: LoopOut,
    pass: LanePass,
    built: BuiltContext,
    tools: ToolSet,
    thresholds: BudgetThresholds,
    why: FollowThroughReason,
  ): Promise<void> {
    const { run, session, resolved, state, env, writer, signal } = turn;
    if (signal.aborted || state.switchToBuild || !hasBudget(state)) {
      return;
    }
    const retry = await this.streamer.stream({
      run,
      session,
      resolved,
      built: {
        ...built,
        messages: [...pass.conversation, { role: 'user', content: followThroughNudge(why) }],
      },
      tools,
      env,
      thresholds,
      writer,
      signal,
    });
    out.failure = retry.error;
    if (retry.responseMessages.length > 0) {
      pass.conversation = retry.conversation;
    }
    if (retry.text.trim()) {
      out.finalText = retry.text;
    }
  }

  /** FOLLOW-THROUGH-PLAN T2.2: in the chat lane, an open item of the owner's list that needs build tools hands the turn
   * over to the build lane. Open items are otherwise the finish pass's (EN15). */
  private handOverOpenItems(turn: LaneTurn): void {
    const { lane, state } = turn;
    if (
      lane === 'quick' &&
      state.autoSwitch &&
      !state.switchToBuild &&
      pendingItems(state).some((item) => state.requestLanes.get(item.id) === 'build')
    ) {
      state.switchToBuild = NEW_PAGES_NEED_BUILD;
    }
  }
}
