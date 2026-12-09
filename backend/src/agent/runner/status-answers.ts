import {
  buildStatusLine,
  elapsedText,
  type BuildKind,
  type BuildStatusData,
  type OptionsPromptData,
} from '@repo/shared/agent';
import { MAKE_REAL_PUBLISH_OPTION } from '@repo/shared/publish';
import { isChangeRequest } from './guardrails';

/**
 * BUILDER-ENHANCEMENTS J8 and J11: what code says to the owner about a build, with no model call: the first build's
 * status and "Try it" lines, the line for a first build that didn't save, and answers to "why is it taking so long"
 * during a run and "nothing is showing" after one that saved nothing. Pure, so each case is tested without a run.
 */

const NOUN: Record<BuildKind, string> = { site: 'site', store: 'store', app: 'app' };

/** The option under an unsaved first build; picking it resumes the build from its draft, without the planner. */
export const CONTINUE_FIRST_BUILD_ID = 'continue-first-build';

/** "Why its taking too long", "is it done?", "any update": a question about the run, not a change to it. */
const STATUS_RE =
  /\b(?:taking (?:so |too |this |that )?long|how (?:much )?longer|how long|why (?:is |it'?s |its )?(?:it |this )?(?:so )?slow|is it (?:done|ready|finished|working)|are you (?:done|finished|there|still|working|stuck)|still (?:working|building|going|there|on it)|what(?:'s| is) (?:happening|going on|taking|the status|the progress)|what are you doing|any (?:update|progress|news)|how(?:'s| is) it going|done yet|ready yet|stuck|frozen)\b|^\s*(?:status|progress|update|eta|hello|hi|hey)\s*\??\s*$/i;

/** "Nothing is showing", "it's blank", "where is my app": the preview looks empty. */
const NOTHING_RE =
  /\b(?:nothing (?:is )?(?:showing|shows|there|happen(?:s|ed|ing)?|loaded|loading|appears?|changed)|(?:it'?s|its|is|page|preview|screen|site|app|store)\s+(?:still\s+)?(?:blank|empty|white)|blank (?:page|screen|preview)|white (?:page|screen)|empty (?:page|screen|preview)|(?:don'?t|can'?t|cannot|do not) see (?:anything|it|the (?:app|site|store)|my)|where(?:'s| is) (?:it|my|the (?:app|site|store))|not (?:showing|loading|there))\b/i;

/** Longer messages carry more than a status question; they go to the run as before. */
const MAX_QUESTION_CHARS = 140;

/** J11: a message sent during a run that only asks how it's going. Change requests are still steered into the run. */
export function isStatusQuestion(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_QUESTION_CHARS &&
    !isChangeRequest(trimmed) &&
    STATUS_RE.test(trimmed)
  );
}

/** J11: after a first build that saved nothing, a message that says the preview is empty, or asks how it's going. */
export function isNothingShowing(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_QUESTION_CHARS &&
    !isChangeRequest(trimmed) &&
    (NOTHING_RE.test(trimmed) || STATUS_RE.test(trimmed))
  );
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function leftText(left: readonly string[]): string {
  return left.length > 0 ? ` Still to do: ${left.join('; ')}.` : '';
}

/**
 * J11: the answer to a status question asked mid-run, from the run's own state: the phase (`currentBuildStatus`), how
 * long it has run and the checklist items still open. No model call, nothing steered into the build.
 */
export function statusAnswer(input: {
  status: BuildStatusData | null;
  startedAt: Date | string;
  now: number;
  left: readonly string[];
}): string {
  const elapsed = elapsedText(
    input.startedAt instanceof Date ? input.startedAt.getTime() : input.startedAt,
    input.now,
  );
  const sofar = elapsed ? `${elapsed} so far` : 'under a minute so far';
  const { status } = input;
  if (!status) {
    return `Still working on it, ${sofar}. My reply follows as soon as it's done.${leftText(input.left)}`;
  }
  const line = sentence(buildStatusLine(status));
  const late = status.phase === 'saved' || status.phase === 'check' || status.phase === 'finish';
  const preview = late
    ? ''
    : status.firstBuild
      ? ' Your preview updates as soon as it saves.'
      : ' Your preview updates when the change saves.';
  return `${late ? 'Nearly there' : 'Still working on it'}, ${sofar}. ${line}${preview}${leftText(input.left)}`;
}

/** How a first build ended, for its status line: everything checked; saved with only the journey tests left (the
 * untested line under the reply says which); or with something still to do (an open item, a page problem, the store). */
export type FirstBuildState = 'ready' | 'untested' | 'unfinished';

/** J8: the first line of a first build's reply, written by code. Only `unfinished` says there's more to do, so it never
 * sits above a reply that has nothing left to list. */
export function firstBuildStatusLine(kind: BuildKind, state: FirstBuildState): string {
  switch (state) {
    case 'ready':
      return `Your ${NOUN[kind]} is ready to try.`;
    case 'untested':
      return `Your ${NOUN[kind]} is in your preview, ready to try.`;
    default:
      return `Your ${NOUN[kind]} is in your preview, with a few things still to finish.`;
  }
}

/** J8: the short "Try it" line under a first build's reply. `hint`: a concrete first thing to try, when code knows one
 * (the sample data's, for example). */
export function tryItLine(kind: BuildKind, hint?: string): string {
  if (hint?.trim()) {
    return `Try it: ${hint.trim()}`;
  }
  switch (kind) {
    case 'app':
      return 'Try it: open the preview and use it the way your members will.';
    case 'store':
      return 'Try it: add something to the cart in the preview and go through checkout like a buyer.';
    default:
      return 'Try it: open the preview on your phone too, and tell me anything you would change.';
  }
}

/** J8: a first build whose write never saved. Said plainly, with what's left and the way on, never the fallback that
 * asks the owner to say it another way. */
export function unsavedFirstBuildText(kind: BuildKind, left: readonly string[]): string {
  const noun = NOUN[kind];
  return `Your ${noun} isn't ready yet. The first version didn't pass its checks, so it didn't save and your preview hasn't changed. I kept the draft, so nothing is lost.${left.length > 0 ? ` Here's what's left: ${left.join('; ')}.` : ''} Press Continue and I'll pick it up from there.`;
}

/** J2: a first build that saved but held a screen back (its `notSaved` line): which screens, in plain words. */
export function heldScreensText(kind: BuildKind, notSaved: string): string {
  const names = [
    ...new Set(
      [...notSaved.matchAll(/src\/(?:pages|components)\/(?:[\w-]+\/)*([\w-]+)\.tsx?/g)].map(
        (match) => match[1]!,
      ),
    ),
  ];
  const which =
    names.length === 0
      ? 'one part of it'
      : names.length === 1
        ? `the ${names[0]} screen`
        : `these screens: ${names.join(', ')}`;
  return `Most of your ${NOUN[kind]} saved, but ${which} didn't pass its checks, so the preview shows the old version there. I kept the draft. Press Continue and I'll finish it.`;
}

/** J8/J11: the Continue option under an unsaved first build (the chat's ordinary options card). */
export function continueOptions(): OptionsPromptData {
  return {
    question: 'Finish the first version?',
    options: [{ id: CONTINUE_FIRST_BUILD_ID, label: 'Continue', recommended: true }],
    allowFreeText: true,
    multiSelect: false,
    answeredOptionId: null,
    answeredOptionIds: [],
    planner: false,
  };
}

/** "Continue", "keep going", or the Continue option: carry on with the draft, not a new plan. */
export function resumesFirstBuild(text: string, optionId: string | null | undefined): boolean {
  return (
    optionId === CONTINUE_FIRST_BUILD_ID ||
    /^\s*(?:please\s+)?(?:continue|go on|keep going|carry on|go ahead|finish it|resume)\b[\s.!]*$/i.test(
      text,
    )
  );
}

/** BUILDER-ENHANCEMENTS K3: the option older first builds offered (K3.6 does it by itself now), and the one the Publish
 * flow sends ("Set up and publish"): code sets up accounts, saved data and who sees what, without the planner. */
export const MAKE_REAL_ID = 'make-real';
export const MAKE_REAL_PUBLISH_ID = MAKE_REAL_PUBLISH_OPTION;

/** "Make it real", "set up accounts", "save the data", "use real data": the owner asks for K3 in their own words. */
const MAKE_REAL_RE =
  /\b(?:make (?:it|this|the app|my app|them) (?:real|live for real)|set ?(?:it )?up (?:the |real |user )?(?:accounts?|sign[- ]?ins?|log[- ]?ins?|users|saved data|real data|the database|a database|data saving)|(?:save|saving|keep|store) (?:the |real |people'?s? |user )?data|(?:real|actual) (?:data|accounts|users)\b(?! in the preview)|stop using (?:the )?sample data|(?:turn off|switch off|get rid of|replace) (?:the )?sample data)/i;
const MAX_MAKE_REAL_CHARS = 160;

/** K3: the owner asks to make an app real (or picked the option for it). */
export function wantsMakeReal(text: string, optionId: string | null | undefined): boolean {
  if (optionId === MAKE_REAL_ID || optionId === MAKE_REAL_PUBLISH_ID) return true;
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_MAKE_REAL_CHARS && MAKE_REAL_RE.test(trimmed);
}
