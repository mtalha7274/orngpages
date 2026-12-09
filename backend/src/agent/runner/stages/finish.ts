import { Injectable, Logger } from '@nestjs/common';
import type { AgentUIMessage } from '@repo/shared/agent';
import { STORE_ADDED_SUMMARY } from '../../../apps/store/store-contract';
import type { ResolvedModel } from '../../../ai/model.factory';
import type { RunToolState } from '../../tools/ai-sdk-adapter';
import { ADMITS_FAILURE_RE, CHANGE_CLAIM_RE } from '../guardrails';
import { fixRequest } from '../site-review';
import type { LaneTurn, LoopOut } from './build-loop';
import { RunChecks, type SiteCheck } from './checks';
import { canContinue, pendingItems, writeText, type LanePass } from './shared';
import { RunStreamer } from './stream';
import { writeBuildStatus } from '../build-status';
import { probeOwnerLine, probeProblemLine, type ProbeProblem } from '../../../apps/probe/app-probe';

/**
 * BUILDER-ENHANCEMENTS EN15: the run's one finish pass. After the build, everything that can still be wrong is found
 * first, without a model call where possible: the site's own problems (an empty page, an unused section, placeholder
 * copy, a design pack's sample copy, what the store contract misses), a buyer trying the store in the preview, the
 * owner's checklist items still open, an edit that didn't save (EN7's done gate), and the browser and design review of
 * the pages that changed. Then at most one pass on the run's own, cached conversation fixes all of it from one list.
 * It replaced five passes that each could add calls: the "finish the site" nudge (and again on the fallback model), two
 * rounds of store fixes, the done gate, the list reminder and the review's own fix pass.
 */

/** Model calls the finish pass may use: the fixes, and one repair if a fix is refused. It ends once a fix saves. */
export const FINISH_STEPS = 2;

/** "All done", "It's ready", "Everything is set up": a reply that says the work is finished. */
const DONE_CLAIM_RE =
  /\b(?:all done|done|finished|completed?|all set|ready|(?:is|it's|now) live|that's it)\b/i;
/** "Not done yet", "isn't finished": the reply already says it isn't. */
const NOT_DONE_RE =
  /(?:\bnot|n't|\bnever|\bstill)\s+(?:yet\s+|quite\s+|fully\s+)?(?:done|finished|complete|ready|set up|saved|working)\b/i;

/** EN7: the reply says the work is finished (or there's no reply, and the closing lines would list the changes as
 * done), and doesn't own up to anything that didn't work. */
export function claimsDone(text: string, state: Pick<RunToolState, 'completedSummaries'>): boolean {
  const reply = text.trim();
  if (!reply) {
    return state.completedSummaries.length > 0;
  }
  return (
    (CHANGE_CLAIM_RE.test(reply) || DONE_CLAIM_RE.test(reply)) &&
    !ADMITS_FAILURE_RE.test(reply) &&
    !NOT_DONE_RE.test(reply)
  );
}

/** The longest opening sentence that is only a status ("Your dating app is ready to try."), not a summary. */
const STATUS_OPENING_MAX = 60;

/**
 * J8: a one-reply first build's message, written before its files, as it reads under code's status line. A last line
 * that announces the work ("Now building it:") is dropped: the work is done by the time it's shown. A short opening
 * sentence that says it's ready is dropped too: the status line above already says how it ended (dev test 2026-11-10:
 * "with a few things still to finish", then "Your dating app is ready to try.").
 */
export function firstBuildMessage(text: string): string {
  let message = text.trim();
  const lines = message.split('\n');
  const last = lines.at(-1)?.trim() ?? '';
  if (lines.length > 1 && last.endsWith(':') && last.length <= 80) {
    message = lines.slice(0, -1).join('\n').trim();
  }
  const opening = /^[^\n.!?]*[.!?](?:\s+|$)/.exec(message)?.[0] ?? '';
  const rest = message.slice(opening.length).trim();
  if (
    opening &&
    rest &&
    opening.trim().length <= STATUS_OPENING_MAX &&
    DONE_CLAIM_RE.test(opening) &&
    !NOT_DONE_RE.test(opening)
  ) {
    message = rest;
  }
  return message;
}

/** EN7: the refused edit as an item of the "Not done yet" list, in plain words. J8: never the tool's own label ("Added
 * timestamp fields to the data model (that change didn't save)" read as done and not done at once, in developer words). */
export function unsavedTitle(state: Pick<RunToolState, 'failedEdit'>): string | null {
  return state.failedEdit ? "The last change you asked for (it didn't save)" : null;
}

/** J8: a checklist item that tests or checks the work: the runner's or the build's own step, never the owner's to do
 * ("Test sign-in, liking, matching and live chat end to end"). */
const TEST_STEP_RE = /^\s*(?:test|check|verify|review|try out)\b/i;
/** J4: an item that adds an app's test or sample data, which code loads from `app/seed.json` (the planner's own final
 * app step reads "Add test data, then test the core journeys"; the dev test listed it as the owner's "Not done yet"). */
export const TEST_DATA_STEP_RE =
  /\b(?:test|sample|demo|seed|dummy|fake)\s+(?:data|records?|content|users?|people|profiles?|members?|accounts?|rows?)\b/i;

/** J8: a step that is the runner's or code's own (testing, test data), never an item the owner still has to see done. */
export function isRunnerStep(title: string): boolean {
  return TEST_STEP_RE.test(title) || TEST_DATA_STEP_RE.test(title);
}

/** EN7: what the reply lists as "Not done yet": the owner's open checklist items (not the test steps), else a refused
 * edit (with items open, the refused edit is one of them). */
export function notDoneTitles(state: RunToolState): string[] {
  const unsaved = unsavedTitle(state);
  const open = openTitles(state);
  // The interaction probe's saves still refused after the finish pass come last.
  return [...(open.length > 0 ? open : unsaved ? [unsaved] : []), ...(state.appProbeLeft ?? [])];
}

/** J11: the checklist the last reply ended with, its items still open (no test steps), for code's answers between
 * runs. */
export function lastOpenItems(history: readonly AgentUIMessage[]): string[] {
  const plan = history
    .findLast((message) => message.role === 'assistant')
    ?.parts.findLast((part) => part.type === 'data-plan');
  if (!plan || plan.type !== 'data-plan') {
    return [];
  }
  return plan.data.items
    .filter(
      (item) =>
        (item.status === 'pending' || item.status === 'in_progress') && !isRunnerStep(item.title),
    )
    .map((item) => item.title);
}

/** J8: the owner's checklist items still open, in their words, without the test steps. */
export function openTitles(state: RunToolState): string[] {
  return pendingItems(state)
    .filter((item) => item.id !== state.checkItemId && !isRunnerStep(item.title))
    .map((item) => item.title);
}

/** What the finish pass found, by where it came from. */
export interface FinishFindings {
  /** J2: files a save held back; the owner sees the old screen until they save. */
  notSaved?: string | null;
  site: string[];
  store: string[];
  open: string[];
  failedEdit: string | null;
  check: SiteCheck | null;
  /** The interaction probe: saves the server refused when the app's forms and buttons were tried. */
  probe?: ProbeProblem[];
  /** K3.6: files code rewrote after the build's write (not a problem: the model reads them before editing). */
  madeReal?: string[];
}

export function hasFindings(found: FinishFindings): boolean {
  return (
    Boolean(found.notSaved) ||
    found.site.length > 0 ||
    found.store.length > 0 ||
    found.open.length > 0 ||
    Boolean(found.failedEdit) ||
    Boolean(found.check) ||
    (found.probe?.length ?? 0) > 0
  );
}

/** EN15: everything the finish pass fixes, in one message (it replaced seven nudges, each with its own wording). */
export function finishRequest(found: FinishFindings): string {
  const parts = [
    ...(found.notSaved
      ? [
          `First, and before anything else: these files didn't save, so the owner still sees the old screen in their place. ${found.notSaved}`,
        ]
      : []),
    ...(found.failedEdit
      ? [
          `Your last edit didn't save ("${found.failedEdit}"), so the project doesn't have it. Its error is above, with the file as it is now: copy a few whole lines exactly from it and make that change again.`,
        ]
      : []),
    ...(found.open.length > 0
      ? [
          `These items from the owner's request aren't ticked as done: ${found.open.join('; ')}. If you already did one, tick it with update_plan; otherwise do it now and tick it.`,
        ]
      : []),
    ...(found.site.length > 0
      ? [
          `The project isn't finished (write any files that weren't saved, import and render every section in its page):\n${found.site.map((problem) => `- ${problem}`).join('\n')}`,
        ]
      : []),
    ...(found.store.length > 0
      ? [
          `A buyer just tried the store in the preview and got stuck:\n${found.store.map((problem) => `- ${problem}`).join('\n')}`,
        ]
      : []),
    ...(found.probe && found.probe.length > 0
      ? [
          `The app's forms and buttons were just tried in the preview as a signed-in member, and these saves failed (the server's own words; the owner would hit the same):\n${found.probe.map((problem) => `- ${probeProblemLine(problem)}`).join('\n')}`,
        ]
      : []),
    ...(found.check
      ? [
          fixRequest(found.check.problems, {
            bigger: found.check.high,
            layouts: found.check.layouts,
          }),
        ]
      : []),
  ];
  const madeReal =
    found.madeReal && found.madeReal.length > 0
      ? `\n\nAfter your write, code set the app up for real people (sign-in, saved data, who sees what) and rewrote ${found.madeReal.join(', ')}. Read one with read_file before you edit it.`
      : '';
  return `(Before you finish:) These problems were found in the project as it is now. Fix all of them now with the tools, on the files as they are now, in as few steps as you can (independent fixes in the same step). Don't ask the owner; if something can't be done, say which and why.${madeReal}\n\n${parts.join('\n\n')}${found.check?.files ? `\n\n${found.check.files}` : ''}\n\nThen reply in one short sentence about what you fixed.`;
}

@Injectable()
export class RunFinish {
  private readonly logger = new Logger(RunFinish.name);

  constructor(
    private readonly checks: RunChecks,
    private readonly streamer: RunStreamer,
  ) {}

  /**
   * The finish pass, once per run, after the build. `planned`: the build worked through a plan the runner ticks (a
   * first build, a planned change), so open plan items aren't the model's to tick and its reply is held for the end.
   * `review`: the browser and design review run (design work whose pages aren't broken). Returns what a buyer still
   * can't do in the store (empty when it works or there's no store).
   */
  async finish(
    turn: LaneTurn,
    out: LoopOut,
    pass: LanePass,
    {
      planned,
      review,
      reviewer,
      madeReal = [],
    }: {
      planned: boolean;
      review: boolean;
      reviewer: ResolvedModel | null;
      /** K3.6: the files code rewrote when it set the app up for real people after the build's write. */
      madeReal?: string[];
    },
  ): Promise<string[]> {
    const { run, session, project, state, env, writer, signal } = turn;
    const stopped = () =>
      Boolean(out.failure || state.cutOff || state.pendingApproval || signal.aborted);
    if (stopped() || state.switchToBuild || (turn.lane === 'quick' && turn.question)) {
      return [];
    }
    const storeAdded = state.completedSummaries.includes(STORE_ADDED_SUMMARY);
    const tryStore = async () =>
      (await this.checks.storeJourney(project, { changedFiles: state.changedFiles, storeAdded })) ??
      [];
    const changed = state.mutationHappened;
    const open = planned ? [] : pendingItems(state).map((item) => item.title);
    const found: FinishFindings = {
      notSaved: state.notSaved,
      // EN15: the site's own problems after build work only, with copy checked in the files this turn wrote: a colour
      // edit doesn't pay to fix placeholder copy elsewhere.
      site:
        changed && turn.lane === 'build'
          ? await this.checks.siteProblems(project, {
              copy: state.changedFiles,
              storeAdded,
              runId: run.id,
            })
          : [],
      store: changed ? await tryStore() : [],
      open: state.presentedOptions ? [] : open,
      // An honest reply ("I couldn't…") ends the turn as it is, and so does one that saved nothing (the failed-edit
      // nudge already retried it); the closing lines list what's open.
      madeReal,
      failedEdit:
        state.failedEdit && (planned || (state.changeSucceeded && claimsDone(out.finalText, state)))
          ? state.failedEdit
          : null,
      check: null,
    };
    // The interaction probe (free): the app's forms and buttons, pressed in the preview as a signed-in member.
    const probe =
      changed && turn.lane === 'build' && !state.presentedOptions
        ? await this.checks.appProbe(project, state.changedFiles, {
            onStart: () => writeBuildStatus(writer, state, 'check'),
          })
        : null;
    found.probe = probe?.problems ?? [];
    // What's still refused is said under the reply ("Not done yet"), unless the fix below clears it.
    state.appProbeLeft = found.probe.map(probeOwnerLine);
    if (review && !state.presentedOptions) {
      // BUILDER-ENHANCEMENTS J9: "Checking it in a browser".
      writeBuildStatus(writer, state, 'check');
      found.check = await this.checks.reviewSite({
        run,
        project,
        session,
        state,
        writer,
        signal,
        reviewer,
      });
    }
    if (!hasFindings(found) || state.presentedOptions) {
      return found.store;
    }
    state.maxSteps = Math.max(state.maxSteps, state.stepsUsed + FINISH_STEPS);
    if (!(await canContinue(state))) {
      await found.check?.settle(false, false);
      return found.store;
    }
    this.logger.warn(
      `agent.run.finish runId=${run.id} lane=${turn.lane} site=${found.site.length} store=${found.store.length} open=${found.open.length} failed_edit=${Boolean(found.failedEdit)} review=${found.check?.problems.length ?? 0} probe=${found.probe?.length ?? 0}`,
    );
    const changesBefore = state.changeSetIds.length;
    const failedEditBefore = state.failedEdit;
    // J9: "Adding the finishing touches" while the pass fixes what the checks found.
    writeBuildStatus(writer, state, 'finish');
    const result = await this.streamer.stream({
      run,
      session,
      resolved: turn.resolved,
      built: {
        ...pass.built,
        messages: [...pass.conversation, { role: 'user', content: finishRequest(found) }],
      },
      tools: pass.tools,
      env,
      thresholds: pass.thresholds,
      writer,
      signal,
      hideText: true,
      stopAfterSave: true,
    });
    if (result.responseMessages.length > 0) {
      pass.conversation = result.conversation;
    }
    out.failure = result.error;
    const fixed = state.changeSetIds.length > changesBefore;
    // A fix that didn't save is the checks' to report (their rows, the site's problems), not a change the owner asked
    // for, so it doesn't hold the reply's "done" unless the owner's own edit was the one refused.
    if (!failedEditBefore) {
      state.failedEdit = null;
    }
    await found.check?.settle(fixed, Boolean(result.error));
    // The probe tries the same pages again after a fix (no model call), so a save is only called fixed when it holds.
    if (probe && found.probe.length > 0 && fixed && !stopped()) {
      const again = await this.checks.appProbe(project, state.changedFiles, { paths: probe.paths });
      state.appProbeLeft = (again?.problems ?? []).map(probeOwnerLine);
      if (again && again.problems.length > 0) {
        this.logger.warn(`agent.app_probe.left runId=${run.id} left=${again.problems.length}`);
      }
    }
    const said = result.text.trim();
    if (fixed && said && !planned && !/^ok\.?$/i.test(said)) {
      writeText(writer, `\n\n${said}`);
      out.finalText = said;
    }
    // PQ2.2: a store that failed is tried as a buyer again (no model call), so "works" is only said when it holds.
    return found.store.length > 0 && fixed && !stopped() ? tryStore() : found.store;
  }
}
