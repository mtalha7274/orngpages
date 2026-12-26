import { z } from 'zod';
import { scanFeatureIntents } from './intent';

/** Behaviors survive intake unchanged, including ones the platform cannot implement. */
export const APP_CAPABILITIES = [
  'pages',
  'store',
  'interactive',
  'accounts',
  'data',
  'actions',
  'files',
  'realtime',
  // AI-KEYS-PLAN AK8.1: AI work inside the app (writing, sorting, grading, reading a photo, a chat with an AI).
  'ai',
] as const;
export const ProjectRequirementSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
  description: z.string().trim().min(1).max(500),
  evidence: z.string().trim().min(1).max(500),
  capabilities: z.array(z.enum(APP_CAPABILITIES)).max(8),
  essential: z.boolean().default(true),
});
export type ProjectRequirement = z.infer<typeof ProjectRequirementSchema>;
export const ProjectIntentSchema = z.object({
  originalRequest: z.string().min(1).max(20_000),
  requests: z.array(z.string().max(20_000)).default([]),
  kind: z.enum(['website', 'app', 'mixed']),
  requirements: z.array(ProjectRequirementSchema),
  /** An explicit choice, never inferred from a generated brief. */
  alternativeApprovedFor: z.string().optional(),
  /** The requirements the owner chose to go ahead without: the ones that couldn't be built when they approved. An
   * approval saved before this was recorded left out every requirement it had (a promotional website). */
  approvedRequirementIds: z.array(z.string()).optional(),
  /** The owner kept this requirement revision while its capabilities were unavailable. */
  keptRequirementsFor: z.string().optional(),
  /** The requirements the owner chose to keep and wait for: saved, but they never stop a later, unrelated request. */
  keptRequirementIds: z.array(z.string()).optional(),
  /** BUILDER-ENHANCEMENTS EN16: an app, store, tool or booking system builds working screens first, with no landing
   * page or contact form unless asked. Decided once, when the project starts (`decideProductFirst`). */
  productFirst: z.boolean().optional(),
});
export type ProjectIntent = z.infer<typeof ProjectIntentSchema>;
/** The catch-all requirement for the whole request, added when the phrase scan finds app behavior in it. The
 * specific requirements carry its checks (verify_project, withUmbrellaCovered). */
export const UMBRELLA_REQUIREMENT_ID = 'requested-behavior';

const SIGNALS: [RegExp, (typeof APP_CAPABILITIES)[number][]][] = [
  [/\b(?:app|dashboard|portal|task manager|interactive)\b/i, ['interactive']],
  [
    /\b(?:accounts|log ?in|sign ?in|customer portal|client portal)\b|\b(?:user|customer|member|staff)\s+account\b|\bprivate\s+(?:data|messages?|files?|portal|area)\b/i,
    ['accounts', 'data'],
  ],
  [
    /\b(?:swipe|workflows?|matchmaking)\b|\bmatching\s+(?:feature|system|engine|profiles|users)\b|\bapproval\s+(?:workflow|system|flow|queue)\b/i,
    ['interactive', 'accounts', 'data', 'actions'],
  ],
  [
    /\b(?:live chat|chat (?:feature|app|system|between|with|rooms?)|messaging|real[ -]?time|live updates)\b|\b(?:add|build|create|enable|implement)\s+(?:a\s+)?chat\b/i,
    ['interactive', 'accounts', 'data', 'realtime'],
  ],
  [
    /\b(?:file uploads?|file attachments?|private files?|upload feature|attachment feature)\b|\b(?:users?|visitors?|customers?)\s+(?:can\s+)?(?:upload|attach)\b/i,
    ['files'],
  ],
  [
    /\b(?:users?|visitors?|customers?)\s+(?:can\s+)?(?:add|create|edit|submit|update|delete)\b/i,
    ['interactive', 'accounts', 'data'],
  ],
  // AI-KEYS-PLAN AK8.1: AI inside the app. Upper case "AI" only, so "said" and "aim" never match.
  [/\b(?:AI|GPT|ChatGPT|LLM)\b|\bartificial intelligence\b/, ['interactive', 'ai']],
];

/** These messages refer to work already requested; they do not introduce an unsupported product feature.
 * Match whole messages so a new behavior appended to a repair or continuation still gets assessed. */
export function isImplementationFollowUp(request: string): boolean {
  const text = request
    .trim()
    .replace(/[.!?]+$/, '')
    .trim();
  return (
    /^(?:please )?(?:continue|resume|finish|keep|carry on)(?: (?:with|on))? (?:building|working on)(?: (?:my|the|this|our|your))? (?:app|application|website|site|project)(?: please)?$/i.test(
      text,
    ) ||
    /^(?:i (?:still )?(?:can't|cannot|can not|don't|do not) see (?:anything|(?:my|the|this) (?:app|website|site|page|preview))|(?:the |my )?(?:app|website|site|page|preview|screen) (?:is|looks|appears) (?:still )?(?:blank|empty|invisible)|nothing (?:is )?(?:showing|visible|displayed))(?:[,;:]? (?:please )?(?:fix (?:it|this)|help))?$/i.test(
      text,
    ) ||
    /^(?:please )?fix (?:the |my )?(?:blank|empty|invisible) (?:app|website|site|page|preview|screen)$/i.test(
      text,
    ) ||
    // The SEO page's "Fix with AI": content fixes (a phone number, hours, a heading), never a new feature.
    request.trim().startsWith('Fix these for Google:\n')
  );
}

export function projectIntent(
  request: string,
  model: readonly ProjectRequirement[] = [],
): ProjectIntent {
  const followUp = isImplementationFollowUp(request);
  const requirements = followUp ? [] : model.map((r) => ({ ...r }));
  const marketing =
    /\b(?:landing page|marketing (?:site|website)|website (?:for|about|promoting))\b/i.test(
      request,
    );
  const capabilities =
    marketing || followUp
      ? []
      : [...new Set(SIGNALS.flatMap(([pattern, needs]) => (pattern.test(request) ? needs : [])))];
  if (
    scanFeatureIntents(request).intents.some(
      (f) => f.feature === 'store' && f.strength === 'explicit',
    )
  )
    capabilities.push('store');
  const backstop = requirements.find((r) => r.id === UMBRELLA_REQUIREMENT_ID);
  if (backstop && capabilities.length) {
    backstop.description = request.slice(0, 500);
    backstop.capabilities = [...new Set([...backstop.capabilities, ...capabilities])];
    backstop.essential = true;
    backstop.evidence = request.slice(0, 500);
  } else if (capabilities.length) {
    requirements.unshift({
      id: UMBRELLA_REQUIREMENT_ID,
      description: request.slice(0, 500),
      evidence: request.slice(0, 500),
      capabilities,
      essential: true,
    });
  }
  const seen = new Set<string>();
  for (const requirement of requirements) {
    let index = seen.size + 1;
    if (seen.has(requirement.id)) {
      while (seen.has(`req-${index}`)) index++;
      requirement.id = `req-${index}`;
    }
    seen.add(requirement.id);
  }
  const app =
    capabilities.some((c) => !['pages', 'store'].includes(c)) ||
    requirements.some(
      (r) => !r.capabilities.length || r.capabilities.some((c) => !['pages', 'store'].includes(c)),
    );
  return {
    originalRequest: request.slice(0, 20_000),
    requests: [request.slice(0, 20_000)],
    kind: app
      ? /\b(?:website|landing page|marketing site)\b/i.test(request)
        ? 'mixed'
        : 'app'
      : 'website',
    requirements,
  };
}

/** EN16: "a tip calculator", "a habit tracker": a tool, not a business card. */
export const TOOL_RE =
  /\b(?:tool|calculator|tracker|generator|converter|quiz|game|planner|organi[sz]er|manager|scheduler|timer|journal|diary|dashboard|splitter|logbook|to-?do|checklist|app|application|platform|portal)s?\b/i;

/** EN16: whether a new project is a product (an app, a store, a tool or a booking system) rather than a business
 * website. A business website keeps its landing page and contact form; a product builds its working screens first. */
export function decideProductFirst(intent: ProjectIntent, text: string): boolean {
  const scan = scanFeatureIntents(text).intents;
  return (
    intent.kind !== 'website' ||
    intent.requirements.some((r) => r.capabilities.includes('store')) ||
    scan.some(
      (f) => (f.feature === 'store' || f.feature === 'bookings') && f.strength === 'explicit',
    ) ||
    TOOL_RE.test(text)
  );
}

/** EN16: the project was started as a product (saved with its intent). */
export function isProductFirst(intent: ProjectIntent | undefined | null): boolean {
  return intent?.productFirst === true;
}

/** A requirement as the owner reads it in a sentence: "Matching feature: browse or swipe…" → "matching feature".
 * The full description is for the model; pasted whole into the chat it read like a log (Kindred, 2026-10-16). */
export function requirementLabel(description: string): string {
  const head = description.split(/[:;.!?]/)[0]!.trim();
  const text = (head.length >= 4 ? head : description.trim()).replace(/\s+/g, ' ');
  const short =
    text.length <= 60
      ? text
      : `${text.slice(0, text.lastIndexOf(' ', 57)).replace(/[,\s]+$/, '')}…`;
  return /^[A-Z][a-z]/.test(short) ? short.charAt(0).toLowerCase() + short.slice(1) : short;
}

/** What a project's app pages have behind them: our own runtime, its owner's Supabase (EXTERNAL-BACKEND-PLAN EB9.4),
 * only the browser, or no app pages at all. */
export type AppRuntime = 'built-in' | 'supabase' | 'browser' | 'off';

const RUNTIME_WORDS: Readonly<Record<AppRuntime, string>> = {
  'built-in': `Expanded app runtime: ${APP_CAPABILITIES.filter((c) => !['pages', 'store'].includes(c)).join(', ')}`,
  supabase:
    "Interactive app pages are on; accounts, data, files and server work are in the owner's own Supabase",
  browser:
    'Interactive app pages are on, with nothing behind them: no accounts, saved data or files',
  off: 'Expanded app runtime: not enabled',
};

/** `built`: the first build is done (CLEAN-APPS-PLAN CL4.1), so these are background for a later message. */
export function intentBlock(intent: ProjectIntent, runtime: AppRuntime, built = false): string {
  const leftOut = leftOutRequirementIds(intent);
  const label = (r: ProjectRequirement) =>
    r.id === UMBRELLA_REQUIREMENT_ID
      ? `the parts of the first request that need ${r.capabilities.join(', ') || 'an implementation assessment'}`
      : requirementLabel(r.description);
  return [
    '## Original owner requirements (authoritative)',
    intent.originalRequest,
    ...intent.requests
      .slice(1)
      .slice(-2)
      .map((request) => request.slice(0, 4000)),
    `Requested output: ${intent.kind}. ${RUNTIME_WORDS[runtime]}.`,
    ...intent.requirements.map(
      (r) =>
        `- ${r.id}: ${r.description}; needs ${r.capabilities.join(', ') || 'an implementation assessment'}${leftOut.has(r.id) ? ' (left out: the owner chose to go ahead without it)' : ''}`,
    ),
    leftOut.size
      ? `The owner chose to go ahead without: ${intent.requirements
          .filter((r) => leftOut.has(r.id))
          .map(label)
          .join(
            '; ',
          )}. Build everything else they asked for and leave those parts out: never fake them, show them as working, or promise them.`
      : 'Build these behaviors, not pages describing them. Never assume the app already exists elsewhere. Unsupported or unknown essential behavior requires an explicit owner choice before substituting another product.',
    ...(built
      ? [
          'The first build is done: these are background. Do what the owner asks now, and test or change earlier behavior only when the new message needs it.',
        ]
      : []),
  ].join('\n');
}

export function mergeProjectIntent(
  previous: ProjectIntent | undefined,
  request: string,
  model: readonly ProjectRequirement[] = [],
): ProjectIntent {
  const next = projectIntent(request, model);
  if (!previous) return next;
  // Older assessments incorrectly saved blank-preview reports as essential unsupported behavior. Recover those
  // records without removing unfamiliar product requirements (which must remain explicit).
  const requirements = previous.requirements.filter((r) => !isImplementationFollowUp(r.evidence));
  for (const requirement of next.requirements) {
    const existing = requirements.find((r) => r.description === requirement.description);
    if (existing) {
      const index = requirements.indexOf(existing);
      requirements[index] = {
        ...existing,
        capabilities: [...new Set([...existing.capabilities, ...requirement.capabilities])],
        essential: existing.essential || requirement.essential,
      };
    } else {
      let index = requirements.length + 1;
      while (requirements.some((r) => r.id === `req-${index}`)) index++;
      requirements.push({ ...requirement, id: `req-${index}` });
    }
  }
  const requests = previous.requests ?? [previous.originalRequest];
  const added = next.requirements.length > 0 && !requests.includes(request);
  return {
    ...previous,
    kind:
      previous.kind === 'mixed' || next.kind === 'mixed'
        ? 'mixed'
        : previous.kind === 'app' || next.kind === 'app'
          ? 'app'
          : previous.kind,
    requirements,
    requests: requests.includes(request) ? requests : [...requests, request],
    // The approval stays: new requirements are checked on their own (`blockedRequirements`). One saved before
    // `approvedRequirementIds` covered everything it had, so it's pinned to those before the new ones join.
    ...(added && previous.alternativeApprovedFor && !previous.approvedRequirementIds
      ? { approvedRequirementIds: previous.requirements.map((r) => r.id) }
      : {}),
  };
}

/** What the owner's approval leaves out: its ids, or every requirement for an approval saved before they were kept. */
export function leftOutRequirementIds(intent: ProjectIntent): ReadonlySet<string> {
  if (!intent.alternativeApprovedFor) return new Set();
  return new Set(intent.approvedRequirementIds ?? intent.requirements.map((r) => r.id));
}

/** The requirements still to build: all of them, less what the owner chose to go ahead without. */
export function activeRequirements(intent: ProjectIntent): ProjectRequirement[] {
  const leftOut = leftOutRequirementIds(intent);
  return intent.requirements.filter((r) => !leftOut.has(r.id));
}

/** What the project is after the owner's choices: with only pages (and a store or order form) left to build, a
 * website. Without an intent, a website. */
export function effectiveKind(intent: ProjectIntent | undefined): ProjectIntent['kind'] {
  if (!intent) return 'website';
  if (!intent.alternativeApprovedFor) return intent.kind;
  return activeRequirements(intent).some(
    (r) => !r.capabilities.length || r.capabilities.some((c) => !['pages', 'store'].includes(c)),
  )
    ? intent.kind
    : 'website';
}

/** The owner typing the go-ahead instead of choosing it: "Build the rest now", "go ahead without it". */
export function isGoAheadWithout(text: string): boolean {
  return /^(?:(?:ok(?:ay)?|yes|sure)[,.!]?\s+)?(?:please\s+)?(?:build (?:the rest|everything else|a website without (?:it|them))|go ahead without (?:it|them|that|those)(?: parts?)?)(?: now)?(?: please)?[.!]?$/i.test(
    text.trim(),
  );
}
export function blockedRequirements(
  intent: ProjectIntent,
  enabled: boolean | readonly (typeof APP_CAPABILITIES)[number][],
): ProjectRequirement[] {
  const leftOut = leftOutRequirementIds(intent);
  const available = Array.isArray(enabled)
    ? enabled
    : enabled
      ? APP_CAPABILITIES
      : ['pages', 'store'];
  return intent.requirements.filter(
    (r) =>
      !leftOut.has(r.id) &&
      r.essential &&
      (!r.capabilities.length || r.capabilities.some((c) => !available.includes(c))),
  );
}

export function alternativeOptionId(intent: ProjectIntent): string {
  return `app-build-website-${fingerprint([intent.requests, intent.requirements])}`;
}

/** Status questions do not change the saved capability decision; new behavior does. */
export function requirementsRevision(intent: ProjectIntent): string {
  return fingerprint(intent.requirements);
}

function fingerprint(value: readonly unknown[]): string {
  let hash = 2166136261;
  for (const char of JSON.stringify(value)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}
