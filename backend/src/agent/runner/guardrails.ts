/** "I've updated the colors", "I just changed your headline", "I've given the section a blue background", … */
export const CHANGE_CLAIM_RE =
  /\bI(?:'ve| have| just|'ve just| have just)?\s+(?:gone ahead and\s+)?(?:updated|changed|adjusted|tweaked|refreshed|recolou?red|colou?red|painted|redesigned|rewritten|rewrote|renamed|applied|set|switched|swapped|replaced|added|removed|deleted|moved|made|created|published|given|gave|turned|edited|fixed|put|shortened|lengthened|translated)\b/i;

/** The reply already owns up to something not working ("I was unable to…", "I couldn't…"): no correction needed. */
export const ADMITS_FAILURE_RE =
  /\b(?:unable to|couldn'?t|could not|wasn'?t able|was not able|can'?t|cannot|didn'?t (?:work|go through)|not possible)\b/i;

export const CHANGE_CLAIM_CORRECTION =
  "\n\nCorrection: that change didn't actually go through, so your project is unchanged. Want me to try again?";

export const EMPTY_REPLY_FALLBACK =
  "I couldn't put an answer together for that one. Could you say it another way, or point at the part of the page you mean?";

/** The turn looked at the site but ended with neither a change nor a reply (it ran out of room even after the
 * follow-through nudge). Never a silent turn: the owner learns nothing changed. */
export const NO_CHANGE_FALLBACK =
  "I looked through your project but didn't get that change made. Nothing was changed. Please send it again, and if you can, point at the part of the page you mean.";

/** J8: a question it looked into with tools but answered with no words. */
export const NO_ANSWER_FALLBACK =
  "I looked through your project but didn't get an answer written. Please ask again and I'll answer it directly.";

export const STEER_PREFIX = '(The owner added while you were working:)';

export function interruptedText(summaries: string[]): string {
  return summaries.length > 0
    ? `I got interrupted before I could finish. Here's what I'd already done: ${summaries.join('; ')}.`
    : 'I got interrupted before I could finish. Nothing on your project changed. Want me to try again?';
}

/** Q1.1 / Q1.2: the turn was stopped by a limit rather than finished by the model. FOLLOW-THROUGH-PLAN T1.4: it
 * also says what's still undone, from the owner's request list. */
export function cutOffText(
  reason: 'loop' | 'step_calls' | 'step_time' | 'turn_time' | 'credits',
  summaries: string[],
  undone: string[] = [],
): string {
  if (reason === 'credits') {
    return outOfCreditsText(summaries, undone);
  }
  const why =
    reason === 'turn_time' || reason === 'step_time'
      ? 'That was taking too long, so I stopped.'
      : 'I got stuck repeating myself, so I stopped.';
  const left = undone.length > 0 ? ` Not done yet: ${undone.join('; ')}.` : '';
  return summaries.length > 0
    ? `${why} Here's what I'd done: ${summaries.join('; ')}.${left} Want me to carry on?`
    : `${why} Nothing on your project changed.${left} Want me to try again${left ? '' : ', maybe with a bit more detail'}?`;
}

/** BUILDER-QUALITY-PLAN BQ0.4: the balance ran out mid-run. The work so far is saved; Continue picks it up. */
export function outOfCreditsText(summaries: string[], undone: string[] = []): string {
  const done = summaries.length > 0 ? ` Saved so far: ${summaries.join('; ')}.` : '';
  const left = undone.length > 0 ? ` Still to do: ${undone.join('; ')}.` : '';
  return `You ran out of credits, so I stopped here.${done}${left} Top up and press Continue, and I'll pick up where I left off.`;
}

/** FOLLOW-THROUGH-PLAN T2.1: the owner's message, split into its requests by the router. */
export function requestListNote(items: { id: string; title: string }[]): string {
  return `(The owner's message asks for ${items.length} things, already on the checklist they see: ${items
    .map((item) => `${item.id}: ${item.title}`)
    .join(
      '; ',
    )}. Do every one. Tick each with update_plan (same ids) in the same step as the change that does it.)`;
}

/** T1.1a: the turn moved to the build lane; it carries on from what the quick lane already did. */
export function handOffNote(done: string[], left: string[]): string {
  const parts = [
    done.length > 0 ? `Already done this turn: ${done.join('; ')}. Don't redo these.` : '',
    left.length > 0
      ? `Still to do: ${left.join('; ')}.`
      : "Do what the owner asked that isn't done yet.",
  ].filter(Boolean);
  return `(This turn moved to design mode because it needs tools the quick edit didn't have. ${parts.join(' ')})`;
}

/** AGENT-QUALITY-PLAN AQ3.2: a planned build's pass ended with steps of the owner's plan still open. */
export function planContinueNudge(items: { id: string; title: string }[]): string {
  return `(System check:) These steps of the plan aren't ticked yet: ${items
    .map((item) => `${item.id}: ${item.title}`)
    .join(
      '; ',
    )}. If a step is already done, tick it with update_plan. Otherwise build it now with the tools, batching independent calls, and tick it as soon as its changes are saved. Don't write to the owner yet.`;
}

/** T2.3: the reply ends with what wasn't done, built from the checklist, not from the model's own claims. CB21: a
 * build that saved work and then hit its cost limit may have done those steps without ticking them, so it says that
 * instead of "Not done yet" (Spark, 2026-10-17: every backend file was saved, the line said none were). */
export function notDoneText(titles: string[], stoppedAfterChanges = false): string {
  if (stoppedAfterChanges) {
    return `I stopped before checking off: ${titles.join('; ')}. What I saved is in your preview, so some of ${titles.length === 1 ? 'it' : 'these'} may already work. Want me to finish and test ${titles.length === 1 ? 'it' : 'them'}?`;
  }
  return `Not done yet: ${titles.join('; ')}. Want me to do ${titles.length === 1 ? 'it' : 'them'} now?`;
}

export function failedAfterChangesText(summaries: string[]): string {
  return `I made these changes before running into a problem: ${summaries.join('; ')}.`;
}

/** Owner-facing copy for a failed run, keyed by `LlmErrorCode` (mirrors the dashboard's error copy). */
export function friendlyError(code: string): string {
  switch (code) {
    case 'RATE_LIMITED':
    case 'PROVIDER_UNAVAILABLE':
      return "I'm having trouble thinking right now. Give it a moment and try again.";
    case 'CONTEXT_TOO_LONG':
      return 'This chat has gotten very long. Try starting a new chat.';
    case 'TIMEOUT':
      return 'That took too long. Please try again.';
    default:
      return 'Something went wrong on our end. Please try again.';
  }
}

/** The owner asked for a change (not a question about the site or their leads). */
/** J8: "create me a dating app" and "build a booking page" are change requests too (their unsaved build got the "say
 * it another way" fallback). */
const CHANGE_REQUEST_RE =
  /\b(?:change|make|create|build|redo|redesign|restyle|update|improve|fix|try|add|remove|replace|swap|use|pick|choose|go ahead|do it|different|better|modern|fresh|new (?:look|design|style)|don'?t like|do not like|hate|surprise|colou?rs?|fonts?|layout|design|publish|go live|launch|undo|revert|put it back)\b/i;
const POLITE_REQUEST_RE = /^\s*(?:can|could|would|will) you\b|^\s*please\b/i;
/** Standing preferences ("never use purple", "from now on…") are for later, not a change to make now. */
const PREFERENCE_RE =
  /\b(?:never|always|from now on|going forward|in (?:the )?future|remember|keep in mind|note that|for next time)\b/i;

export function isChangeRequest(text: string): boolean {
  const trimmed = text.trim();
  const isQuestion = trimmed.endsWith('?') && !POLITE_REQUEST_RE.test(trimmed);
  return !isQuestion && !PREFERENCE_RE.test(trimmed) && CHANGE_REQUEST_RE.test(trimmed);
}

/** Why a turn that was asked for a change gets its one follow-through nudge. */
export type FollowThroughReason = 'claimed' | 'failed' | 'asked';

const FOLLOW_THROUGH_WHY: Readonly<Record<FollowThroughReason, string>> = {
  claimed: 'Your reply says the site was changed, but no change was saved.',
  failed: "Your edit didn't go through, so nothing on the site has changed yet.",
  asked:
    'The owner asked for a change, but nothing on the site has changed yet: you asked or described what you would do instead of doing it.',
};

/**
 * BUILDER-ENHANCEMENTS EN15: the one "make the change now" nudge a turn may get (it replaced three, each with its own
 * wording, and up to two of them a turn). It continues the turn's own exchange, so a refused edit's error and the file
 * as it is now are right above it.
 */
export function followThroughNudge(reason: FollowThroughReason): string {
  return `(System check:) ${FOLLOW_THROUGH_WHY[reason]} Make the change now with your editing tools (edit_files, update_theme…). After a refused edit, copy a few whole lines exactly from the file in its error. Don't ask the owner and don't announce: pick the best option yourself. If it truly can't be done, say so plainly. Then reply in one or two short sentences.`;
}
