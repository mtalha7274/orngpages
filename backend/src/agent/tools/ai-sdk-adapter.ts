import {
  type ApprovalKind,
  type AgentUIMessage,
  type DetailsFormData,
  type OptionsPromptData,
  type PageUpdatedData,
  type PlanItem,
  type StepData,
} from '@repo/shared/agent';
import { sectionIdForFile } from '@repo/shared';
import type { SecretRequestData } from '@repo/shared/app';
import { jsonSchema, tool, type ToolSet, type UIMessageStreamWriter } from 'ai';
import { z } from 'zod';
import type { AgentTool, ToolContext, ToolResult } from '../../chat/tools/agent-tool.interface';
import { runTool, toToolMessageContent, wrapUntrusted } from '../../chat/tools/tool-executor';
import type { PendingApproval } from '../../database/entities';
import { approvalCard, approvalKindFor, isSectionMutation } from './approval-policy';
import { toModelSchema } from './model-schema';
import { lockedRefusalPath } from './locked-refusals';
import { modelOptions } from './option-ids';
import { callInTurn } from './tool-calls';
import { type Lane, type RequestKind, SWITCH_TOOL } from '../runner/lanes';
import { FIRST_BUILD_POLICY } from '../runner/first-build-policy';
import { statusOnWrite, statusOnWriteResult, writeBuildStatus } from '../runner/build-status';

export type AgentWriter = UIMessageStreamWriter<AgentUIMessage>;

/** Everything a run accumulates from its tool calls (A5). Mutable, owned by one run. */
/** The tools that write site code; their results say which files a save held back. */
const CODE_WRITE_TOOLS = new Set(['write_files', 'edit_files']);

export interface RunToolState {
  usedTools: boolean;
  /** A tool that changes something (page, leads, memory, publishing) succeeded this run. */
  changeSucceeded: boolean;
  mutationHappened: boolean;
  sectionMutations: number;
  /** CHAT-RELIABILITY-PLAN R2.2: changes that can move the layout (new or rewritten files, sections, pages, section
   * styles). Copy edits (`edit_files`) don't count, so they never trigger the visual check. */
  layoutChanges: number;
  themeChanged: boolean;
  completedSummaries: string[];
  changeSetIds: string[];
  /** BUILD-REVIEW J2: files the latest code write held back as a draft (its `notSaved` line), or null when every file
   * saved. A held page means the owner still sees the old screen, so a save with this set isn't "done". */
  notSaved: string | null;
  /** The interaction probe's problems still there after the finish pass, in the owner's words ("Not done yet"). */
  appProbeLeft: string[];
  pendingApproval: PendingApproval | null;
  presentedOptions: boolean;
  /** PROTOTYPE-QUALITY-PLAN PQ1.11: a details form asked for during a first or planned build, shown when the build
   * ends instead of stopping it (`holdsDetails`). */
  heldDetails: DetailsFormData | null;
  /** APP-INTENT-PLAN AD8: tools that succeeded this turn (did `add_feature` set the store up?). */
  succeededTools: Set<string>;
  /** PRODUCT-REVIEW §2.5: files this turn's changes wrote, so the site check opens the pages they show up on. */
  changedFiles: Set<string>;
  /** B9.2.6: every call that isn't a read waits for the previous one, so changes land in the order the model
   * asked for them; reads run straight away, concurrently. */
  sequence: Promise<unknown>;
  /** Tool calls running or waiting their turn: a stopped run waits for the running ones (`callsSettled`). */
  openCalls: Set<Promise<unknown>>;
  /** Site edits that were refused (text not found, build broke…): the runner sends the model back to retry. */
  failedEdits: number;
  /** BUILDER-ENHANCEMENTS EN7: the last site edit was refused (its build failed, or its text wasn't found) and no edit
   * saved since: what it was for, in the owner's words. The done gate gives one more turn, then says it's not done. */
  failedEdit: string | null;
  /** CODE-EXPORT-PLAN CE1.13.8: edits refused because the owner locked the file. Not retried: the agent asks instead. */
  lockedRefusals: number;
  /** CE1.13.5: the locked paths those refusals named, in order, for the reply's Unlock card. */
  lockedPaths: Set<string>;
  /** AI-COST-PLAN Q1.1: how often each exact call (tool + input) was made this turn. */
  callCounts: Map<string, number>;
  /** Bound photo research across different queries as well as exact repeats. */
  photoSearches: number;
  /** verify_project calls this turn that were rejected or didn't verify everything (see MAX_VERIFY_FAILURES). */
  verifyFailures: number;
  /** AGENT-QUALITY-PLAN AQ1.4: how each exact call went the last time it ran: null when it worked, else its error.
   * A repeat of a failed call is told it failed, never that it's done. */
  callOutcomes: Map<string, string | null>;
  /** Model calls (steps) used this turn, across retries and nudges (Q1.2: one budget per turn). */
  stepsUsed: number;
  /** Why the turn was cut short, if it was: the same call over and over, too many calls or too long a step,
   * or the turn's time ran out. Set once; the runner stops and tells the owner. */
  cutOff: CutOffReason | null;
  /** When the turn must end (epoch ms). */
  deadline: number;
  /** EB9.1: calls waiting for the owner's Supabase right now (`AgentTool.waitsOutside`). */
  outsideCalls: number;
  /** Since when, counted once for calls side by side. */
  outsideSince: number;
  /** Tool calls one model call may make before it's cut off (per lane, Q1.2). */
  maxCallsPerStep: number;
  /** Model calls this lane may make in the turn. */
  maxSteps: number;
  /** The model asked for the build lane (Q2): the runner restarts the turn there. */
  switchToBuild: string | null;
  /** The latest `update_plan` checklist, for the build lane's completion check (CHAT-RELIABILITY-PLAN R1.3). */
  plan: PlanItem[] | null;
  /** PLAN-MODE-PLAN PM1: the planner's plan text, kept with every rewrite of the checklist so it never drops out. */
  planDraft: string | null;
  /** PRICING-PLAN P2.3: what this run has cost so far, its priciest single call, and what it may spend now (what it
   * holds). No call starts once the cost so far plus the priciest call so far would pass it. */
  costUsd: number;
  priciestCallUsd: number;
  budgetUsd: number;
  /** BUILDER-QUALITY-PLAN BQ0.4: holds more of the owner's balance and raises `budgetUsd` (`refillBudget`). `empty`:
   * the balance is gone. Null when no one pays for the run. */
  holdMore: (() => Promise<'more' | 'empty'>) | null;
  /** The initial MVP, including retries while its first build is unfinished. */
  firstBuild: boolean;
  /** The lane the turn is in now (set by the runner per lane pass). */
  lane: Lane | null;
  /** FOLLOW-THROUGH-PLAN T1.1/T1.6: the chat lane hands over to build by itself when it can't do the job. */
  autoSwitch: boolean;
  /** T1.5/T1.2: this request needs build tools (a new page or section), so the quick lane may hand over. */
  needsBuildTools: boolean;
  /** T2.1: `plan` holds the owner's requests as the router split them (the server's list, checked at the end). */
  requestList: boolean;
  /** T2.1: the lane each request on the server's list needs, by item id. */
  requestLanes: Map<string, RequestKind>;
  /** T2.2: the lane pass already sent its "these items aren't done" nudge. */
  listNudged: boolean;
  /** CHAT-PANEL-PLAN CP2.1: the plan step the runner is working on now; the step rows written meanwhile nest under it. */
  activeStep: string | null;
  /** AGENT-QUALITY-PLAN AQ3.2: a planned build works through its checklist in one loop and ticks it with `update_plan`;
   * the item it's on is kept in progress (`activeStep`) so the owner sees the work move. */
  planDriven: boolean;
  /** AQ3.2: the plan's last "check" item, which the runner does itself (structure check, screenshots). */
  checkItemId: string | null;
}

const LAYOUT_TOOLS = new Set(['write_files', 'add_page', 'remove_page']);

/** `credits`: the owner's balance ran out mid-run (BQ0.4); the work so far is kept and continues after a top-up. */
export type CutOffReason = 'loop' | 'step_calls' | 'step_time' | 'turn_time' | 'credits';

/** The input with object keys sorted, and the call's own owner-facing `reason`/`summary` left out (wording isn't a new
 * call). Only at the top: deeper down they're the owner's data, like a post's `summary` field. */
function stable(value: unknown, top = true): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stable(item, false));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !top || (key !== 'reason' && key !== 'summary'))
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([key, inner]) => [key, stable(inner, false)]),
    );
  }
  return value;
}

/** Q1.1: a stable key for "the same call": the tool and its input. A read is only the same if nothing changed on
 * the site since (reading a file again after editing it is fine). */
function callKey(agentTool: AgentTool, input: unknown, state: RunToolState): string {
  const epoch = agentTool.kind === 'read' ? `@${state.changeSetIds.length}` : '';
  return `${agentTool.name}${epoch}:${JSON.stringify(stable(input))}`;
}

/** The `data-plan` part for the checklist as it is now (PM1: with the plan text, when the planner wrote one). */
export function planData(state: RunToolState): { items: PlanItem[]; draft?: string } {
  return { items: state.plan ?? [], ...(state.planDraft ? { draft: state.planDraft } : {}) };
}

export function emptyRunToolState(): RunToolState {
  return {
    usedTools: false,
    changeSucceeded: false,
    mutationHappened: false,
    sectionMutations: 0,
    layoutChanges: 0,
    themeChanged: false,
    completedSummaries: [],
    changeSetIds: [],
    notSaved: null,
    appProbeLeft: [],
    pendingApproval: null,
    plan: null,
    planDraft: null,
    presentedOptions: false,
    heldDetails: null,
    succeededTools: new Set(),
    changedFiles: new Set(),
    sequence: Promise.resolve(),
    openCalls: new Set(),
    failedEdits: 0,
    failedEdit: null,
    lockedRefusals: 0,
    lockedPaths: new Set(),
    callCounts: new Map(),
    photoSearches: 0,
    verifyFailures: 0,
    callOutcomes: new Map(),
    stepsUsed: 0,
    cutOff: null,
    deadline: Number.POSITIVE_INFINITY,
    outsideCalls: 0,
    outsideSince: 0,
    maxCallsPerStep: 8,
    maxSteps: 16,
    switchToBuild: null,
    costUsd: 0,
    priciestCallUsd: 0,
    budgetUsd: Number.POSITIVE_INFINITY,
    holdMore: null,
    firstBuild: false,
    lane: null,
    autoSwitch: false,
    needsBuildTools: false,
    requestList: false,
    requestLanes: new Map(),
    listNudged: false,
    activeStep: null,
    planDriven: false,
    checkItemId: null,
  };
}

const PLAN_STATUSES: ReadonlySet<string> = new Set(['pending', 'in_progress', 'done', 'skipped']);

/**
 * AGENT-QUALITY-PLAN AQ3.3: what an `update_plan` call does to the checklist. A list the server made (the owner's
 * requests, the planner's steps) keeps its ids, titles and order: the model only moves statuses, and never the
 * runner's own check item. A checklist the model started itself it may rewrite whole. In a planned build the item
 * being worked on stays in progress, so the owner sees the work move from step to step.
 */
export function mergePlan(state: RunToolState, items: unknown): PlanItem[] {
  const incoming = Array.isArray(items) ? (items as PlanItem[]) : [];
  if (!state.requestList || !state.plan) {
    return incoming;
  }
  const statuses = new Map(
    incoming
      .filter(
        (item) =>
          item !== null &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          PLAN_STATUSES.has(item.status),
      )
      .map((item) => [item.id, item.status]),
  );
  let merged = state.plan.map((item) =>
    item.id !== state.checkItemId && statuses.has(item.id)
      ? { ...item, status: statuses.get(item.id)! }
      : item,
  );
  if (state.planDriven) {
    const working = (item: PlanItem) => item.id !== state.checkItemId;
    if (!merged.some((item) => working(item) && item.status === 'in_progress')) {
      const next = merged.find((item) => working(item) && item.status === 'pending');
      if (next) {
        merged = merged.map((item) =>
          item.id === next.id ? { ...item, status: 'in_progress' as const } : item,
        );
      }
    }
    state.activeStep =
      merged.find((item) => working(item) && item.status === 'in_progress')?.id ?? null;
  }
  return merged;
}

/** T1.1: the build gate refused a page whose file doesn't exist: the model tried to add a page by editing
 * `site.json`, which only the build lane's tools can do. */
const MISSING_PAGE_RE = /Page \S+ points to \S+, which doesn't exist/;
/** What the owner sees when the turn hands over (the switch's `why`). */
export const NEW_PAGES_NEED_BUILD = 'New pages need the design mode.';

/** P2.3: whether another model call fits the run's cost ceiling, judged by its priciest call so far. */
export function withinCostBudget(state: RunToolState): boolean {
  return state.costUsd + state.priciestCallUsd <= state.budgetUsd;
}

/** BQ0.4: a run holds more of the balance once less than this (or twice its priciest call) is left of what it holds. */
const REFILL_MARGIN_USD = 0.02;

/** BUILDER-QUALITY-PLAN BQ0.4: a job has no limit but the owner's balance. Before what it holds runs low, a run paid
 * from the balance holds more; when nothing more can be held and the next call wouldn't fit, it's out of credits and
 * stops (`cutOff: 'credits'`), keeping its work, to continue once the owner has credits again. Whether another call
 * fits. */
export async function refillBudget(state: RunToolState): Promise<boolean> {
  const left = state.budgetUsd - state.costUsd;
  if (state.holdMore && left < Math.max(2 * state.priciestCallUsd, REFILL_MARGIN_USD)) {
    const result = await state.holdMore();
    if (result === 'empty' && !withinCostBudget(state)) {
      state.cutOff ??= 'credits';
    }
  }
  return withinCostBudget(state);
}

/** Calls of one tool+input allowed per turn (`AgentTool.maxCalls` for tools that may answer differently later); repeats
 * are refused. */
const REPEAT_LIMIT = 1;
/** AGENT-QUALITY-PLAN AQ1.4: refused repeats before the turn is cut off. It was one, which ended turns that had already
 * done good work over a single retried edit ("I got stuck repeating myself"). */
const REFUSALS_BEFORE_CUT_OFF = 2;
export const MAX_PHOTO_SEARCHES = 4;

/**
 * PQ1.11: a first or planned build doesn't stop for a details form. The Lahore Bakery's golden run (2026-10-23) asked
 * for bank details right after turning the store on, and the turn ended there: the home page stayed the template. The
 * form is held and shown when the build ends; until it's answered the pages leave those facts out.
 */
export function holdsDetails(state: RunToolState): boolean {
  return state.firstBuild || state.planDriven;
}

const HELD_DETAILS_NEXT =
  "The owner sees this form when the build ends. Don't wait for it: keep building now and leave these facts off the pages; their answers come with their next message.";

function photoResearchAvailable(state: RunToolState): boolean {
  return (
    state.photoSearches < (state.firstBuild ? FIRST_BUILD_POLICY.photoSearches : MAX_PHOTO_SEARCHES)
  );
}

/** Failed behavior checks per turn before verify_project answers VERIFY_LIMIT: the Kindred build (2026-10-16) spent
 * 10 of its 14 calls on rejected journeys. What's still unverified is reported, and the next turn starts with a fresh
 * allowance. The tool stays in the list: a model that calls a tool it no longer has fails the call, and taking it
 * away mid-turn made models call it anyway. */
export const MAX_VERIFY_FAILURES = 4;

export function activeToolNames(names: string[], state: RunToolState): string[] {
  return names.filter(
    (name) => !(name === 'search_stock_photos' && !photoResearchAvailable(state)),
  );
}

export interface ToolRunEnv {
  /** Per-call context minus the call id (the adapter fills it in). EB9.1: who asked, and what stops them, are never
   * left out in a run: without them a shared tool would act as the owner. */
  context: Omit<ToolContext, 'toolCallId'> &
    Required<Pick<ToolContext, 'actorUserId' | 'impersonated' | 'signal'>>;
  writer: AgentWriter;
  state: RunToolState;
  /** The assistant message this run is building (its id is the run id). */
  assistantMessageId: string;
  explicitPublishIntent: boolean;
  liveUrl: string | null;
  /** Tool call ids the owner has already approved (continuation runs). */
  preApproved: Set<string>;
  /** Classify new behavior before the next model pass can plan or mutate. */
  assessRequest?: (request: string) => Promise<void>;
  /** Called after every successful mutation: changelog, project-wide `page.updated`, before/after. */
  onMutation: (change: PageUpdatedData) => Promise<{ before: string | null; after: string | null }>;
}

const SECTION_ID_KEYS = ['sectionId', 'afterSectionId'] as const;

/** Sections a mutating call is about to touch, for the preview's "AI is working here" shimmer: explicit ids,
 * or the section files it edits (`src/sections/Hero.tsx` → `hero`). */
function sectionIdsFromInput(input: unknown): string[] {
  if (!input || typeof input !== 'object') {
    return [];
  }
  const record = input as Record<string, unknown>;
  const ids = SECTION_ID_KEYS.map((key) => record[key]).filter(
    (value): value is string => typeof value === 'string',
  );
  if (Array.isArray(record.sectionIds)) {
    ids.push(...record.sectionIds.filter((value): value is string => typeof value === 'string'));
  }
  const paths = [
    record.path,
    record.from,
    ...[record.edits, record.files].flatMap((list) =>
      Array.isArray(list) ? list.map((item) => (item as { path?: unknown }).path) : [],
    ),
  ].filter((value): value is string => typeof value === 'string');
  for (const path of paths) {
    const id = sectionIdForFile(path);
    if (id && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
}

function safeLabel(agentTool: AgentTool, input: unknown): string {
  try {
    return agentTool.label(input);
  } catch {
    return 'Working on it…';
  }
}

function writeStep(writer: AgentWriter, step: StepData, activeStep: string | null): void {
  writer.write({
    type: 'data-step',
    id: step.toolCallId,
    data: activeStep ? { ...step, planItemId: activeStep } : step,
  });
}

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: a call that waits for the owner's Supabase (`waitsOutside`) gets that time back at the
 * end of the turn, and the stream's silence limit doesn't count it: nothing is sent to a model meanwhile.
 */
async function outsideTheTurn<T>(
  agentTool: AgentTool,
  state: RunToolState,
  work: () => Promise<T>,
): Promise<T> {
  if (!agentTool.waitsOutside) return work();
  if (state.outsideCalls === 0) state.outsideSince = Date.now();
  state.outsideCalls += 1;
  try {
    return await work();
  } finally {
    state.outsideCalls -= 1;
    if (state.outsideCalls === 0) state.deadline += Date.now() - state.outsideSince;
  }
}

/**
 * Runs one the AI tool call the way every run does it (A4.1–A4.7): approval gate, "running" step row, the
 * preview shimmer, the actual `runTool` (validation + error folding stay in the executor), then the finished
 * step row, page-updated signal, cards, options and plan parts.
 */
export async function executeAgentTool(
  agentTool: AgentTool,
  input: unknown,
  toolCallId: string,
  env: ToolRunEnv,
): Promise<ToolResult> {
  const { writer, state } = env;
  state.usedTools = true;
  const label = safeLabel(agentTool, input);
  if (agentTool.name === 'search_stock_photos') {
    if (!photoResearchAvailable(state))
      return {
        ok: false,
        error: {
          code: 'PHOTO_SEARCH_LIMIT',
          message:
            'The photo-search budget for this turn is used. Build the requested screens now.',
          hint: 'Use photos already returned or a designed empty state. Do not make more photo searches.',
        },
      };
    state.photoSearches += 1;
  }
  if (agentTool.name === 'verify_project' && state.verifyFailures >= MAX_VERIFY_FAILURES)
    return {
      ok: false,
      error: {
        code: 'VERIFY_LIMIT',
        message: 'Behavior checks are done for this turn.',
        hint: "Don't change code to suit the checker. Tell the owner in plain words what works and what is still untested.",
      },
    };

  // Q1.1: the same call again does nothing new; say so instead of running it. Models that lose track of what
  // they did (grok-4.3 on a redesign) otherwise repeat whole batches, each repeat re-sending the context.
  const key = callKey(agentTool, input, state);
  const count = (state.callCounts.get(key) ?? 0) + 1;
  state.callCounts.set(key, count);
  const allowed = agentTool.maxCalls ?? REPEAT_LIMIT;
  if (count > allowed) {
    if (count > allowed + REFUSALS_BEFORE_CUT_OFF) {
      state.cutOff ??= 'loop';
    }
    // AQ1.4: a failed call repeated used to hear "it's done", and the model then told the owner a change was made.
    const failed = state.callOutcomes.get(key);
    return failed
      ? {
          ok: false,
          error: {
            code: 'REPEATED_FAILED_CALL',
            message: `This exact ${agentTool.name} call already failed in this turn: ${failed}`,
            hint: 'Sent again unchanged it fails the same way, and nothing has changed yet. Change the input (for an edit, copy the exact current text from the file shown with that error, or read_file it again), or take another approach.',
          },
        }
      : {
          ok: false,
          error: {
            code: 'REPEATED_CALL',
            message: `You already made this exact ${agentTool.name} call in this turn, and it worked.`,
            hint: "It doesn't need doing again. Make the next, different change, or reply to the owner if everything is done.",
          },
        };
  }

  const approval: ApprovalKind | null = env.preApproved.has(toolCallId)
    ? null
    : approvalKindFor(
        agentTool.name,
        {
          explicitPublishIntent: env.explicitPublishIntent,
          sectionMutations: state.sectionMutations,
          themeChanged: state.themeChanged,
          firstBuild: state.firstBuild && !env.context.project.firstBuildCompletedAt,
        },
        input,
      );
  if (approval && !state.pendingApproval) {
    writer.write({
      type: 'data-approval',
      id: toolCallId,
      data: approvalCard(approval, toolCallId, { liveUrl: env.liveUrl, detail: label }),
    });
    state.pendingApproval = {
      toolCallId,
      toolName: agentTool.name,
      input,
      assistantMessageId: env.assistantMessageId,
    };
    return {
      ok: false,
      error: {
        code: 'APPROVAL_REQUIRED',
        message: 'Waiting for the owner to confirm on the card shown in the chat.',
        hint: 'Stop here. Tell the owner in one short sentence that you are waiting for them to confirm.',
      },
    };
  }
  if (approval && state.pendingApproval) {
    return {
      ok: false,
      error: {
        code: 'APPROVAL_REQUIRED',
        message: 'Another confirmation is already waiting for the owner.',
        hint: 'Stop here and wait for the owner.',
      },
    };
  }

  // BUILDER-ENHANCEMENTS J9: the run's phase in code's words (writing, checking), for the chat and the canvas.
  if (agentTool.kind === 'mutate') {
    statusOnWrite(writer, state);
  } else if (agentTool.name === 'verify_project') {
    writeBuildStatus(writer, state, 'check');
  }
  const isUi = agentTool.kind === 'ui';
  if (!isUi) {
    writeStep(
      writer,
      {
        toolCallId,
        label,
        status: 'running',
        summary: null,
        changeSetId: null,
        affectedSectionIds: [],
        before: null,
        after: null,
        undone: false,
      },
      state.activeStep,
    );
  }
  const targetSections = agentTool.kind === 'mutate' ? sectionIdsFromInput(input) : [];
  if (targetSections.length > 0) {
    writer.write({
      type: 'data-editing-section',
      data: { sectionIds: targetSections, active: true },
      transient: true,
    });
  }

  const context: ToolContext = {
    ...env.context,
    toolCallId,
    explicitPublishIntent: env.explicitPublishIntent || env.preApproved.has(toolCallId),
  };
  let result = await outsideTheTurn(agentTool, state, () => runTool(agentTool, context, input));
  if (!result.ok && state.lane === 'quick' && MISSING_PAGE_RE.test(result.error.message)) {
    if (state.autoSwitch) {
      // T1.1: don't let a lane without the tools keep trying; the runner restarts the turn in the build lane.
      state.switchToBuild ??= NEW_PAGES_NEED_BUILD;
    } else {
      // T1.3: the error names the way out.
      result = {
        ...result,
        error: {
          ...result.error,
          hint: `${result.error.hint ?? ''} New pages need switch_to_build: call it now and nothing else.`.trim(),
        },
      };
    }
  }
  state.callOutcomes.set(key, result.ok ? null : result.error.message.slice(0, 600));
  if (agentTool.kind === 'mutate') {
    // J9: a refused write is "fixing it, try 2", never shown as done.
    statusOnWriteResult(writer, state, result);
  }
  if (agentTool.name === 'verify_project' && (!result.ok || result.verified !== true)) {
    state.verifyFailures += 1;
  }
  // CAPABILITIES-PLAN CB3: "Turned on Database and Users" in the chat; the project panel lists them at once.
  if (
    result.ok &&
    Array.isArray(result.added) &&
    result.added.length > 0 &&
    Array.isArray(result.capabilities)
  ) {
    writer.write({
      type: 'data-capability',
      id: `capability-${toolCallId}`,
      data: { enabled: result.capabilities as string[], label: String(result.summary) },
    });
  }
  if (result.ok && agentTool.kind !== 'read' && agentTool.kind !== 'ui') {
    state.changeSucceeded = true;
    if (agentTool.kind === 'mutate') {
      state.failedEdit = null;
    }
  } else if (
    !result.ok &&
    agentTool.kind === 'mutate' &&
    result.error.code !== 'NO_CHANGE' &&
    !result.error.final
  ) {
    // Q1.3: "nothing changed" isn't a failure to retry; CE1.13.8: nor is a file the owner locked.
    if (/locked by the owner/.test(result.error.message)) {
      state.lockedRefusals += 1;
      const lockedPath = lockedRefusalPath(result.error.message);
      if (lockedPath) {
        state.lockedPaths.add(lockedPath);
      }
    } else {
      state.failedEdits += 1;
      state.failedEdit = label.replace(/…$/, '').trim() || 'The last change';
    }
  }

  if (targetSections.length > 0) {
    writer.write({
      type: 'data-editing-section',
      data: { sectionIds: targetSections, active: false },
      transient: true,
    });
  }

  let before: string | null = null;
  let after: string | null = null;
  const success = result.ok ? result : null;
  const changeSetId = typeof success?.changeSetId === 'string' ? success.changeSetId : null;
  const affectedSectionIds = Array.isArray(success?.affectedSectionIds)
    ? (success.affectedSectionIds as string[])
    : [];
  if (success && CODE_WRITE_TOOLS.has(agentTool.name)) {
    // Each code write reports every file still held back, so the latest result is the current state.
    state.notSaved = typeof success.notSaved === 'string' ? success.notSaved : null;
  }
  if (success && changeSetId) {
    state.mutationHappened = true;
    state.changeSetIds.push(changeSetId);
    state.completedSummaries.push((success.summary as string | undefined) ?? 'Made a change.');
    if (isSectionMutation(agentTool.name)) {
      state.sectionMutations += 1;
    }
    if (success.themeChanged) {
      state.themeChanged = true;
    }
    if (LAYOUT_TOOLS.has(agentTool.name)) {
      state.layoutChanges += 1;
    }
    const change: PageUpdatedData = {
      contentVersion:
        (success.contentVersion as number | undefined) ?? env.context.project.contentVersion,
      changeSetId,
      affectedSectionIds,
      themeChanged: Boolean(success.themeChanged),
      settingsChanged: Boolean(success.settingsChanged),
    };
    writer.write({ type: 'data-page-updated', data: change, transient: true });
    ({ before, after } = await env.onMutation(change));
  }

  if (!isUi) {
    writeStep(
      writer,
      {
        toolCallId,
        label,
        status: result.ok ? 'done' : 'failed',
        summary: result.ok
          ? ((result.summary as string | undefined) ?? null)
          : result.error.message,
        changeSetId,
        affectedSectionIds,
        before,
        after,
        undone: false,
      },
      state.activeStep,
    );
  }

  const card = agentTool.toCard?.(result) ?? null;
  if (card) {
    writer.write({ type: 'data-card', id: `card-${toolCallId}`, data: card });
  }
  const ask = agentTool.ask?.(result, input) ?? null;
  if (ask) {
    if (ask.stops) state.presentedOptions = true;
    writer.write(
      ask.part.type === 'backend'
        ? { type: 'data-backend', id: `backend-${toolCallId}`, data: ask.part.data }
        : { type: 'data-options', id: `options-${toolCallId}`, data: ask.part.data },
    );
  }
  if (result.ok && agentTool.name === 'present_options') {
    state.presentedOptions = true;
    const options: OptionsPromptData = {
      question: result.question as string,
      options: modelOptions(result.options as OptionsPromptData['options']),
      allowFreeText: Boolean(result.allowFreeText),
      multiSelect: Boolean(result.multiSelect),
      answeredOptionId: null,
      answeredOptionIds: [],
      planner: false,
    };
    writer.write({ type: 'data-options', id: `options-${toolCallId}`, data: options });
  }
  let held = false;
  if (result.ok && agentTool.name === 'request_details') {
    const form: DetailsFormData = {
      formId: `details-${toolCallId}`,
      title: result.title as string,
      intro: (result.intro as string | undefined) ?? null,
      fields: result.fields as DetailsFormData['fields'],
      answer: null,
    };
    if (holdsDetails(state)) {
      // PQ1.11: shown by the runner once the build is done (the last form asked wins).
      state.heldDetails = form;
      held = true;
    } else {
      // APP-INTENT-PLAN AD9: a form card; like a question, the turn waits for the owner.
      state.presentedOptions = true;
      writer.write({ type: 'data-details', id: form.formId, data: form });
    }
  }
  if (result.ok && agentTool.name === 'request_secret') {
    // APP-INTENT-PLAN AD16: a secure card; the value goes from the owner to encrypted storage, never back here.
    state.presentedOptions = true;
    const secretCard: SecretRequestData = {
      formId: `secret-${toolCallId}`,
      name: result.name as string,
      group: result.group as string,
      description: result.description as string,
      answer: null,
    };
    writer.write({ type: 'data-secret', id: secretCard.formId, data: secretCard });
  }
  if (result.ok) {
    state.succeededTools.add(agentTool.name);
    if (Array.isArray(result.files)) {
      for (const file of result.files) {
        if (typeof file === 'string') {
          state.changedFiles.add(file);
        }
      }
    }
  }
  if (result.ok && agentTool.name === SWITCH_TOOL) {
    state.switchToBuild = typeof result.why === 'string' ? result.why : 'needs design work';
  }
  if (result.ok && agentTool.name === 'update_plan') {
    state.plan = mergePlan(state, (input as { items?: unknown }).items);
    writer.write({
      type: 'data-plan',
      id: 'plan',
      data: planData(state),
    });
  }
  return held && result.ok ? { ...result, next: HELD_DETAILS_NEXT } : result;
}

/** A4.1: every registered the AI tool as an AI SDK tool, bound to one run. Same order and definitions every
 * run (B9.2.4), so the tool list stays a stable, cacheable prompt prefix. */
export function toAiSdkTools(tools: readonly AgentTool[], env: ToolRunEnv): ToolSet {
  return Object.fromEntries(
    tools.map((agentTool) => [
      agentTool.name,
      tool({
        description: agentTool.description,
        // Model-facing JSON Schema, provider-safe (see `toModelSchema`). `runTool` validates every call against the
        // tool's full zod schema, so nothing looser than before is ever accepted.
        inputSchema: jsonSchema(modelSchemaFor(agentTool)),
        execute: (input: unknown, { toolCallId, abortSignal }) =>
          callInTurn(agentTool, env.state, abortSignal, () =>
            executeAgentTool(agentTool, input, toolCallId, env),
          ),
        toModelOutput: ({ output }) => ({
          type: 'text',
          value: toToolMessageContent(
            wrapUntrusted(output, agentTool.untrustedFields),
            agentTool.maxResultChars,
          ),
        }),
      }),
    ]),
  );
}

const modelSchemas = new WeakMap<AgentTool, Record<string, unknown>>();

/** Built once per tool (the same bytes every run keeps the tool list a stable, cacheable prompt prefix). */
function modelSchemaFor(agentTool: AgentTool): Record<string, unknown> {
  let schema = modelSchemas.get(agentTool);
  if (!schema) {
    // `io: 'input'`: what the model sends, before any zod `.transform()`; `unrepresentable: 'any'` so a transform
    // degrades to an unconstrained field instead of throwing (same settings as `ToolRegistry`).
    schema = toModelSchema(
      z.toJSONSchema(agentTool.input, { target: 'draft-7', io: 'input', unrepresentable: 'any' }),
    ) as Record<string, unknown>;
    modelSchemas.set(agentTool, schema);
  }
  return schema;
}
