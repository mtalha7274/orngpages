import type { RunOutcomeLabel, RunStatus } from '../../../database/entities';
import type { CutOffReason } from '../../tools/ai-sdk-adapter';
import {
  ADMITS_FAILURE_RE,
  CHANGE_CLAIM_CORRECTION,
  CHANGE_CLAIM_RE,
  cutOffText,
  EMPTY_REPLY_FALLBACK,
  NO_ANSWER_FALLBACK,
  NO_CHANGE_FALLBACK,
  notDoneText,
} from '../guardrails';

/**
 * PRODUCT-REVIEW §2.1, the summary stage: what the owner reads after the model's own reply, in fixed words (never left
 * to the model), and how the turn is labelled. Pure, so every case is tested without a run.
 */

/** "Matching feature and chat feature aren't tested yet. …": what the owner reads when checks didn't all pass. */
export function untestedText(labels: string[]): string {
  const list =
    labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)!}`;
  const sentence = `${list.charAt(0).toUpperCase()}${list.slice(1)}`;
  return labels.length === 1
    ? `${sentence} isn't tested yet. Try it in the preview, or ask me to test it again.`
    : `${sentence} aren't tested yet. Try them in the preview, or ask me to test them again.`;
}

export const FIRST_BUILD_INCOMPLETE_TEXT =
  'The first build is incomplete. The saved work is kept, but the requested project still needs to be finished and checked.';

/** PROTOTYPE-QUALITY-PLAN PQ2.2: the store journey still fails after the fixes. Never "Done" for a shop buyers can't use. */
export const STORE_NOT_WORKING_TEXT =
  "The shop isn't working for buyers yet: I tried it like a customer would and couldn't get to checkout. Say go and I'll keep fixing it.";

export interface ClosingInput {
  /** The model's reply so far. */
  finalText: string;
  cutOff: CutOffReason | null;
  /** The owner-facing summaries of the changes that went through. */
  completedSummaries: string[];
  /** The owner's checklist items still open, and an edit that didn't save (EN7). */
  pendingTitles: string[];
  /** EN7: the reply says the work is done (`claimsDone`); with items still open the "Not done yet" line corrects it. */
  claimedDone?: boolean;
  usedTools: boolean;
  changeSucceeded: boolean;
  mutationHappened: boolean;
  pendingApproval: boolean;
  presentedOptions: boolean;
  /** The owner asked for a change (not a question). */
  changeRequest: boolean;
  /** App requirements not verified yet, by label (GA6). */
  untestedLabels: string[];
  unverifiedCount: number;
  firstBuildIncomplete: boolean;
  /** The run's cost ceiling stopped it. */
  overBudget: boolean;
  /** PQ2.2: a buyer still can't get through the store. */
  storeBroken?: boolean;
  /** A planned build's finished steps, in the owner's words: the reply when the model wrote none. */
  doneSteps?: string[];
  /** J8: a one-reply first build whose write never saved: this line (what's left, Continue) is the whole reply. */
  firstBuildUnsaved?: string | null;
  /** J8: the code-written "Try it" line under a first build's reply. */
  tryIt?: string | null;
}

/**
 * The lines written under the model's reply, in order. Q1.1/Q1.2: a limit stopped the turn; never end in silence;
 * correct a claim no tool backs up; GA6: what isn't tested; L2.1: an unfinished first build; T2.3/Y5.2: what's still
 * undone, from the checklist rather than the model's account of it.
 */
export function closingLines(input: ClosingInput): string[] {
  const lines: string[] = [];
  const reply = input.finalText.trim();
  if (input.firstBuildUnsaved && !input.cutOff) {
    // J8: one plain line with what's left; no "say it another way", no list of refused edits, no untested lines.
    return [input.firstBuildUnsaved];
  }
  if (input.cutOff) {
    lines.push(cutOffText(input.cutOff, input.completedSummaries, input.pendingTitles));
  } else if (!reply && !input.usedTools) {
    lines.push(EMPTY_REPLY_FALLBACK);
  } else if (!reply && input.doneSteps?.length) {
    // A planned build whose summary came back empty: its steps were written for the owner, so they're the reply.
    const unfinished = Boolean(input.unverifiedCount || input.firstBuildIncomplete);
    lines.push(
      `${unfinished ? "Here's what's ready to look at:" : "It's ready. Here's what I did:"}\n${input.doneSteps
        .map((step) => `- ${step}`)
        .join('\n')}`,
    );
  } else if (!reply && input.completedSummaries.length > 0) {
    // Changes went through but the model didn't say anything: say what changed, in its own summaries (once each).
    lines.push(
      `${input.unverifiedCount || input.firstBuildIncomplete || input.pendingTitles.length > 0 ? 'Saved changes' : 'Done'}: ${[...new Set(input.completedSummaries)].join('; ')}.`,
    );
  } else if (
    !reply &&
    !input.changeSucceeded &&
    !input.pendingApproval &&
    !input.presentedOptions
  ) {
    // It read the site but neither changed it nor said a word, even after the nudge. J8: after tools, never the
    // fallback that asks the owner to say it another way.
    lines.push(input.changeRequest ? NO_CHANGE_FALLBACK : NO_ANSWER_FALLBACK);
  } else if (
    !input.changeSucceeded &&
    CHANGE_CLAIM_RE.test(reply) &&
    !ADMITS_FAILURE_RE.test(reply)
  ) {
    // It said it changed something, but no change went through: correct the claim.
    lines.push(CHANGE_CLAIM_CORRECTION);
  }
  const waiting = input.pendingApproval || input.presentedOptions || input.cutOff !== null;
  if (input.tryIt && !waiting) {
    lines.push(input.tryIt);
  }
  if (input.untestedLabels.length > 0 && input.mutationHappened && !waiting) {
    lines.push(untestedText(input.untestedLabels));
  }
  if (input.storeBroken && !waiting) {
    lines.push(STORE_NOT_WORKING_TEXT);
  } else if (input.firstBuildIncomplete && input.unverifiedCount === 0 && !waiting) {
    lines.push(FIRST_BUILD_INCOMPLETE_TEXT);
  }
  if (input.pendingTitles.length > 0 && !waiting) {
    const stoppedAfterChanges = input.mutationHappened && input.overBudget;
    const notDone = notDoneText(input.pendingTitles, stoppedAfterChanges);
    // EN7: the reply said it was done; the done gate's extra turn didn't finish it, so say so plainly.
    lines.push(
      input.claimedDone && reply && !stoppedAfterChanges
        ? `Correction: not all of that is finished. ${notDone}`
        : notDone,
    );
  }
  return lines;
}

export interface OutcomeInput {
  chargeOk: boolean;
  status: RunStatus;
  cutOff: boolean;
  pendingApproval: boolean;
  presentedOptions: boolean;
  /** App requirements not verified yet. */
  unverified: boolean;
  firstBuildIncomplete: boolean;
  /** Items of the owner's checklist still open. */
  pendingItems: boolean;
  mutationHappened: boolean;
  /** A question in the chat lane. */
  question: boolean;
}

/** CHAT-BUILDER-PLAN Y1.2 / FOLLOW-THROUGH-PLAN T2.4: how the turn ended, for the admin's quality numbers. */
export function outcomeLabel(input: OutcomeInput): RunOutcomeLabel {
  if (!input.chargeOk) return 'out_of_credits';
  if (input.status === 'FAILED') return 'failed';
  if (input.status === 'ABORTED' || input.status === 'INTERRUPTED') return 'stopped';
  if (input.cutOff) return 'cut_off';
  if (input.pendingApproval) return 'awaiting_approval';
  if (input.presentedOptions) return 'asked';
  if (input.unverified || input.firstBuildIncomplete || input.pendingItems) return 'partly_done';
  if (input.mutationHappened) return 'done';
  return input.question ? 'answered' : 'no_change';
}
