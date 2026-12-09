import { ACTION_HOLD_USD, MICROS_PER_USD, type CreditAction } from '@repo/shared/plans';

/** Operating limits, not prices. OFFER-PLAN OF5.3 (2026-10-18): no money limit on any job, a first build on welcome
 * credits included (the $0.40 target and $0.60 ceiling of BQ0.2 are gone): a build runs until it's done or the
 * balance is gone, then stops between steps, keeps its work and continues after a top-up (BQ0.4). The step and time
 * limits below stay: they stop a stuck model, not spending. */
export const FIRST_BUILD_POLICY = {
  // A first build that resumes from saved code (the run before was cut short) works step by step in the build lane.
  maxSteps: 40,
  timeoutMs: 20 * 60_000,
  photoSearches: 2,
  // BUILDER-ENHANCEMENTS EN14: a new project's first build is one reply (every file in one write_files) plus at most
  // one repair of a refused write on the same, cached conversation.
  replySteps: 2,
  // An app also tests its journeys (verify_project), then replies. Its sample data rides in the write (J4).
  appReplySteps: 5,
} as const;

/** What a job may spend for now: what it holds (it holds more as it spends, `RunCharging.applyBudget`, so only the
 * balance limits it, BQ0.4 / OF5.3). A job no one pays for (`heldMicros` null: our team signed in as the owner,
 * credits off) stops at its starting hold. */
export function runBudgetUsd(action: CreditAction, heldMicros: number | null): number {
  return heldMicros === null ? ACTION_HOLD_USD[action] : heldMicros / MICROS_PER_USD;
}

/** CAPABILITIES-PLAN CB5: an MVP that looks finished, built step by step so the owner watches the plan tick.
 * CLEAN-APPS-PLAN CL1/CL3: app screens are a clean product UI, and the preview is filled with test data, so the first
 * build is a working prototype. BUILDER-QUALITY-PLAN BQ7.2: only the first build's scope; how to work a plan step by
 * step, the test data and `verify_project` are in the build lane and the plan note, and capabilities turn on with the
 * save that uses them (`impliedCapabilities`). The planner reads this too. */
export const FIRST_BUILD_SCOPE = `First build: a working MVP, as a prototype the owner can try, with a beautiful, finished-looking UI.
Scope: the smallest set of screens and features that makes the owner's core idea work end to end, plus everything
they explicitly asked for. No unrequested extras (dashboards, analytics, admin tools, notifications, filters,
settings pages, extra marketing pages); spend the effort on polish instead. Never silently drop a requested feature.
Fewest screens: merge screens that share a job.
Look: a website gets one distinctive direction applied everywhere; app screens get a clean, quiet product UI. Real
copy, responsive layouts and designed loading, empty and error states. Every box has content: no empty or purely
decorative cards.
Photos: a business website's public pages show real photos (its look comes with stock photos for the business), and
a store's products each have their own. On the live app, private screens show the photos its visitors upload, or none;
the preview's sample people (app/seed.json) have stock portraits, so the owner sees the app full.
When a choice only the owner can make blocks the core feature, ask one short question with present_options instead of
guessing; otherwise decide like a good designer and build.
Once the core works and its checks pass, stop, and suggest at most two optional extras for a later turn.`;
