import { type AgentUIMessage, BACKEND_CONNECTED_OPTION } from '@repo/shared/agent';
import { type AppRuntime, type ProjectRequirement, requirementLabel } from '@repo/shared/app';
import type { RegionGroup } from '@repo/shared/backend';
import { NEEDS_BUILT_IN } from '../../apps/feature-intent.service';
import { BACKEND_COST_YES } from '../../chat/tools/shared/backend-cost';

/**
 * EXTERNAL-BACKEND-PLAN EB9.4: what in the owner's words needs a backend, and so their Supabase where that is the one a
 * project can have. Pure: `RunBackend` asks the account and the project.
 */

/** Work that needs a server, which our own backend doesn't do: the assessment gives it no capability. */
const SERVER_WORK_RE =
  /\b(?:sms|text messages?|texts? (?:me|them|customers|clients|members)|whatsapp (?:message|reminder|notification)s?|web ?hooks?|cron|scheduled|nightly|(?:every|each) (?:night|morning|day|week|month|hour)|daily|weekly|reminders?|(?:sends?|gets?|receives?) (?:an? )?(?:automatic )?e-?mails?|confirmation e-?mails?|google sign-?in|(?:sign|log) ?in with google|third-party api|integrat\w+ with|sync\w* with)\b/i;

/** Taking payments for real: the assessment files it under the store, which is an order request form (SX1). */
const PAYMENT_RE =
  /\b(?:stripe|paypal|(?:card|online) payments?|pay(?:s|ing)? (?:online|by card)|paid (?:plans?|subscriptions?|memberships?)|subscriptions?)\b/i;

const said = (requirement: ProjectRequirement) =>
  `${requirement.description}\n${requirement.evidence}`;

export function needsPayments(requirement: ProjectRequirement): boolean {
  return (
    requirement.capabilities.every((capability) => ['pages', 'store'].includes(capability)) &&
    PAYMENT_RE.test(said(requirement))
  );
}

/** Work only Supabase does, whether or not our own backend is on. */
export function needsServer(requirement: ProjectRequirement): boolean {
  return (
    needsPayments(requirement) ||
    (requirement.capabilities.length === 0 && SERVER_WORK_RE.test(said(requirement)))
  );
}

/** Accounts, saved data, uploads, server work: what a page alone would only fake. */
export function needsBackend(requirement: ProjectRequirement): boolean {
  return requirement.capabilities.some((c) => NEEDS_BUILT_IN.has(c)) || needsServer(requirement);
}

/** What the app pages have behind them, from what the model was given to change it with. */
export function runtimeOf(tools: object, interactive: boolean, noBackend = false): AppRuntime {
  if (!interactive) return 'off';
  if ('get_backend' in tools) return 'supabase';
  return noBackend ? 'browser' : 'built-in';
}

/** A message sent while the turn runs asks for what this turn has no backend for. */
export const NEEDS_NEXT_TURN =
  "(What the owner just added needs a backend this turn doesn't have. Finish the rest, build nothing that fakes it, and end by asking them to send that part once more: it's set up first then.)";

/** What the owner reads it's for. */
const NEED_WORDS: Readonly<Record<string, string>> = {
  accounts: 'sign-in for your visitors',
  data: 'saving what they add',
  files: 'their uploads',
  realtime: 'live updates',
  actions: 'automated steps',
};

/** "sign-in for your visitors, saving what they add and taking payments". */
export function backendFor(needs: readonly ProjectRequirement[]): string | null {
  const capabilities = new Set<string>(needs.flatMap((need) => need.capabilities));
  const parts = [
    ...Object.entries(NEED_WORDS).flatMap(([id, words]) => (capabilities.has(id) ? [words] : [])),
    ...(needs.some(needsPayments) ? ['taking payments'] : []),
    ...needs
      .filter((need) => need.capabilities.length === 0)
      .map((need) => requirementLabel(need.description)),
  ];
  const last = parts.pop();
  if (!last) return null;
  return parts.length > 0 ? `${parts.join(', ')} and ${last}` : last;
}

/** "Connect my Supabase", "use Supabase for the bookings": not a question about it. */
export function asksForSupabase(text: string): boolean {
  return (
    /\bsupabase\b/i.test(text) &&
    /\b(?:connect|link|use|using|set ?up|add|switch|move|make|create|build|store|save|with|on)\b/i.test(
      text,
    ) &&
    !/^\s*(?:what|why|how|who|when|where|is|are|does|do|did|can you (?:explain|tell))\b[^.!]*\?\s*$/i.test(
      text,
    )
  );
}

/** Messages that only pass the owner's part on (the card, the yes to a cost): the request is the one before them. */
const PASSES_ON: ReadonlySet<string | null | undefined> = new Set([
  BACKEND_CONNECTED_OPTION,
  BACKEND_COST_YES,
]);

export function resumesBackend(message: AgentUIMessage | null | undefined): boolean {
  return PASSES_ON.has(message?.metadata?.optionId);
}

/** The owner's own request behind a message: itself, or what was asked before their Supabase had to come first. */
export function requestBehind(
  history: readonly AgentUIMessage[],
  messageId: string | null,
): AgentUIMessage | null {
  const at = history.findIndex((message) => message.id === messageId);
  if (at === -1) return null;
  if (!resumesBackend(history[at])) return history[at]!;
  return (
    history
      .slice(0, at)
      .findLast((message) => message.role === 'user' && !resumesBackend(message)) ?? history[at]!
  );
}

/** Where a new Supabase project goes: near the owner, whose visitors usually are too. */
export function nearTimeZone(timeZone: string, at = new Date()): RegionGroup {
  let offset = 0;
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value;
    const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? '');
    if (match) offset = Number(`${match[1]}1`) * (Number(match[2]) + Number(match[3]) / 60);
  } catch {
    // A time zone we don't know: the middle one.
  }
  if (offset <= -2) return 'americas';
  return offset >= 5 ? 'apac' : 'emea';
}
