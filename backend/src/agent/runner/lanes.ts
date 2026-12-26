import { asksForStore, scanFeatureIntents } from '@repo/shared/app';

/**
 * AI-COST-PLAN Q2: every turn runs in one of two lanes, each with its own model, tools, prompt addendum, context and
 * step limit. A typo fix shouldn't pay for a redesign's setup, and a redesign should get more help than a typo.
 *
 * - `quick`, the chat lane: changes to what's there, data edits, questions, publishing and domains. It was two lanes
 *   (quick and ask) with the same model, tools and price until PRODUCT-REVIEW §1 merged them; the id stays `quick` so
 *   stored runs and request lists keep their meaning.
 * - `build`: design work, new pages and sections, stores, and a new project's first build (there's no intake lane
 *   any more: the first message goes straight to the planner and the build).
 */
export type Lane = 'quick' | 'build';
/** What one request is, as the word rules and the router label it: a change (`quick`), design work (`build`) or a
 * question (`ask`). A question runs in the chat lane; the label still decides its billing ("Questions") and that it
 * isn't nudged into an edit. */
export type RequestKind = 'quick' | 'build' | 'ask';

/** The lane a request kind runs in. */
export function laneFor(kind: RequestKind): Lane {
  return kind === 'build' ? 'build' : 'quick';
}
export type LaneSource = 'rules' | 'classifier' | 'switch' | 'default';

export interface LaneConfig {
  /** Which model the factory gives this lane. */
  model: 'chat' | 'build';
  /** Tools the model gets, by name. A fixed list per lane keeps the prompt prefix cacheable. */
  tools: readonly string[];
  /** Model calls in one turn (shared by retries and nudges), capped by `AI_MAX_STEPS`. */
  maxSteps: number;
  /** Earlier turns kept word for word; older ones live in the chat summary. */
  historyRuns: number;
  /** Tool calls one model call may make before it's cut off (Q1.2). */
  maxCallsPerStep: number;
  /** The whole turn's time limit (Q1.2). */
  turnTimeoutMs: number;
}

/** The model asks for the build lane with this when a request needs more than its lane offers. */
export const SWITCH_TOOL = 'switch_to_build';

/**
 * FOLLOW-THROUGH-PLAN T7.4: the chat lanes' time comes from their steps, not a flat 2 minutes. A step with a slow
 * host now waits at most 20 s before it's resent (T7.3), plus up to ~10 s of reply (the T7.2 probe's slowest), so
 * 40 s covers a slow step with room to spare. A flat 2 minutes for 4 steps left 30 s each, and a nudge on a slow
 * host ran out of time in production. Recheck against the p90 step time on the admin speed page
 * (CHAT-BUILDER-PLAN Y1.4) once it has a week of calls.
 */
export const CHAT_STEP_ALLOWANCE_MS = 40_000;
// 2026-10-10: 4 left no room to read two files, edit and reply; the turn ended without the change.
const CHAT_STEPS = 6;

/**
 * The chat lane's tools. AGENT-QUALITY-PLAN AQ3.5 gave the quick and ask lanes one tool set because the router's choice
 * between them was often a coin flip ("publish the site to make the fixes live", "then add more samples"), and a lane
 * without the tool for the job made one up. PRODUCT-REVIEW §1 then merged the two lanes.
 */
const CHAT_TOOLS = [
  'check_site',
  'delete_file',
  'edit_files',
  // ANALYTICS-SEO-PLAN AS3.4: "how many people visited?" is answered from data.
  'get_analytics',
  'get_domain_status',
  'get_publish_status',
  // EXTERNAL-BACKEND-PLAN EB9.2: "who wrote to me this week?", "use the photo I sent before".
  'list_contacts',
  'list_files',
  'list_images',
  'list_recent_changes',
  'present_options',
  'publish_site',
  'read_attachment',
  'read_file',
  'read_link',
  'request_details',
  'revert_change',
  'search_stock_photos',
  // ANALYTICS-SEO-PLAN AS4.4.
  'seo_review',
  // EB9.2: the browser tab icon and the project's name.
  'set_site_icon',
  'start_domain_connection',
  SWITCH_TOOL,
  // FOLLOW-THROUGH-PLAN T2.1: ticks the request list in the same step as each change.
  'update_plan',
  'update_project',
  'update_site_settings',
  'update_theme',
] as const;

export const LANES: Record<Lane, LaneConfig> = {
  quick: {
    model: 'chat',
    tools: CHAT_TOOLS,
    maxSteps: CHAT_STEPS,
    historyRuns: 2,
    maxCallsPerStep: 8,
    turnTimeoutMs: CHAT_STEPS * CHAT_STEP_ALLOWANCE_MS,
  },
  build: {
    model: 'build',
    tools: [
      'add_block',
      'add_page',
      'check_site',
      'verify_project',
      'delete_file',
      'edit_files',
      'import_site',
      'layout_examples',
      'list_files',
      // EXTERNAL-BACKEND-PLAN EB9.2.
      'list_images',
      'list_recent_changes',
      'present_options',
      'read_attachment',
      'read_file',
      'read_link',
      'remove_page',
      'rename_file',
      'request_details',
      'revert_change',
      'search_stock_photos',
      'seo_review',
      'set_site_icon',
      'update_page_settings',
      'update_plan',
      'update_site_settings',
      'update_theme',
      'write_files',
    ],
    maxSteps: 10,
    historyRuns: 3,
    // A rebuild writes a dozen files or so in one go (theme, styles and each section).
    maxCallsPerStep: 16,
    // Writing a whole site is thousands of output tokens, plus the visual check.
    turnTimeoutMs: 10 * 60_000,
  },
};

/** The chat lanes' app tools: reading and small changes to the site's data, never setting up a store. */
const CHAT_APP_TOOLS = [
  // CAPABILITIES-PLAN CB3: a quick edit that needs a table can turn the Database on itself.
  'enable_capability',
  'create_ai_key',
  'verify_project',
  'add_collection',
  'add_records',
  'check_app',
  'delete_records',
  'find_usages',
  'list_orders',
  'list_records',
  'list_secrets',
  'request_secret',
  'search_files',
  'update_records',
  'update_schema',
  'update_store_settings',
] as const;

/**
 * DYNAMIC-SITES-PLAN DY2.3: tools added to a lane only for accounts with the `apps` flag (DY0.1), so nobody else's tool
 * list (and cached prompt prefix) changes. Setting up and designing in the build lane; data edits in the chat lanes.
 */
export const APP_LANE_TOOLS: Partial<Record<Lane, readonly string[]>> = {
  build: [
    'enable_capability',
    'create_ai_key',
    'add_collection',
    'add_feature',
    'add_records',
    'check_app',
    'delete_records',
    'find_usages',
    'list_orders',
    'list_records',
    'list_secrets',
    'request_secret',
    'search_files',
    'update_records',
    'update_schema',
    'update_store_settings',
  ],
  // DY2.8: search_files goes to everyone after its eval (§20.5); until then, accounts with app features.
  // PLAN-MODE-PLAN PM4: small backend changes (a field, a rule, a new table with a few rows) are quick edits too;
  // setting up a store (`add_feature`) is still build work, and the chat lane hands it over.
  quick: CHAT_APP_TOOLS,
};

/** EXTERNAL-BACKEND-PLAN EB9.4: the app tools that don't work on our own database: all that's left of them on a project
 * without one. */
export const PLATFORM_APP_TOOLS = [
  'enable_capability',
  'create_ai_key',
  'find_usages',
  'list_secrets',
  'request_secret',
  'search_files',
] as const;

/** EB9.4: on a project whose backend is its owner's Supabase: all of it where things are built, and a look at it (never a
 * change) for questions and small edits. */
export const BACKEND_LANE_TOOLS: Record<Lane, readonly string[]> = {
  build: [
    'get_backend',
    'create_backend',
    'change_database',
    'query_database',
    'deploy_function',
    'get_backend_logs',
    'set_up_sign_in',
    'add_owner_steps',
  ],
  quick: ['get_backend', 'query_database', 'get_backend_logs', 'add_owner_steps'],
};

export interface LaneToolsFor {
  /** EN15: the project has data or asks for it. */
  appTools: boolean;
  /** Our own database, sign-in and files are what it works on, or its owner's lists are there (`app/schema.json`). */
  ownData: boolean;
  /** Its owner's Supabase, which the chat may use. */
  supabase: boolean;
}

/** The tools a lane gives the model: the same list on every turn of a project that stays what it is. */
export function laneTools(lane: Lane, { appTools, ownData, supabase }: LaneToolsFor): Set<string> {
  const app = APP_LANE_TOOLS[lane] ?? [];
  return new Set([
    ...LANES[lane].tools,
    ...(appTools && ownData ? app : []),
    ...((appTools && !ownData) || supabase
      ? PLATFORM_APP_TOOLS.filter((name) => app.includes(name))
      : []),
    ...(supabase ? BACKEND_LANE_TOOLS[lane] : []),
  ]);
}

/** A rebuild, a new page or section, or "make it better": design work. */
/** After "the whole site": not when the rest of the sentence is only about colours or fonts. */
const NOT_JUST_STYLE =
  '(?![^.!?]*\\b(?:darker|lighter|brighter|warmer|cooler|colou?rs?|fonts?|background)\\b)';

const BUILD_RE = new RegExp(
  [
    're-?design|rebuild|revamp|overhaul|makeover|face-?lift|from scratch|start over|surprise me',
    'new (?:look|design|style|layout|theme|page|section)',
    // "the whole site a bit darker" is a colour change (quick), not a redesign.
    `(?:whole|entire|complete(?:ly)?|full) (?:site|website|design|page|look|layout|redesign)${NOT_JUST_STYLE}`,
    'best[- ]looking',
    '(?:look|looks|looking) (?:bad|ugly|boring|dated|old|off|terrible|plain|cheap|generic|bland|amateur)',
    '(?:look|looks|feel|feels) (?:more |a (?:bit|lot) more |much more )?(?:modern|professional|premium|polished|elegant|fresh|clean|stylish|beautiful|better|nicer)',
    "(?:don'?t|do not) (?:really )?like (?:it|this|that|the (?:site|website|design|look))",
    'hate (?:it|this|that|the (?:site|website|design|look))',
    '(?:make|making) (?:it|the (?:site|website|page|design)|my (?:site|website)) (?:look )?(?:better|nicer|modern|beautiful|pretty|professional|premium|stunning|amazing|good)',
    '(?:update|change|redo|refresh|improve|rework|modernis|moderniz)\\w* (?:the |my |this |our )?(?:(?:whole |entire |overall )?(?:design|look|layout)|(?:whole |entire |overall )style)',
    '(?:redo|refresh|improve|rework|modernis|moderniz)\\w* (?:the |my |this |our )?(?:whole |entire )?(?:site|website)',
    '(?:another|more) (?:page|section)s?',
  ]
    .map((part) => `(?:${part})`)
    .join('|')
    .replace(/^/, '\\b(?:')
    .concat(')\\b'),
  'i',
);

/** FOLLOW-THROUGH-PLAN T3.1: a verb that makes something new, then (within 8 words) the page or section it makes. */
const NEW_PAGE_RE =
  /\b(?:add|create|make|build|need|want|include|set up)\b((?:\s+[\w'&-]+){0,8}?)\s+(?:pages?|sections?)\b/i;
/** "add my phone to the contact page": the page is where the change goes, not something new. And "make the about
 * page shorter": a page named with "the", "my" or "this" already exists. */
const LOCATION_RE =
  /\b(?:to|on|in|into|from|onto)\s+(?:the|my|this|that|our|your)\b|^\s*(?:the|my|this|that|our|your|its)\b/i;
/** Legal pages, named after a creation verb even without the word "page" ("add a privacy policy"). */
const LEGAL_PAGE_RE =
  /\b(?:add|create|make|build|need|want|include|set up)\b(?:\s+[\w'&-]+){0,4}?\s+(?:privacy policy|privacy notice|terms (?:of (?:use|service)|and conditions|& conditions)|cookie policy|t&cs?)\b/i;

/** T3.1: the owner asks for a new page or section, so the job needs the build lane's tools. */
export function asksForNewPageOrSection(text: string): boolean {
  if (LEGAL_PAGE_RE.test(text)) {
    return true;
  }
  const match = NEW_PAGE_RE.exec(text);
  return Boolean(match && !LOCATION_RE.test(match[1] ?? ''));
}

/** T3.2: the owner says something they asked for wasn't done. */
export const FOLLOW_UP_RE =
  /\b(?:why (?:didn'?t|did not|haven'?t|have not|hasn'?t|has not|wasn'?t|weren'?t|isn'?t|aren'?t) (?:you|it|they|the)|you (?:didn'?t|did not|forgot|missed|haven'?t|have not|skipped)|(?:still|it'?s still) (?:no|not|missing|doesn'?t|don'?t|can'?t|isn'?t)|where (?:is|are) (?:the|my))\b/i;

/** T2.1: a message that holds more than one request: two or more sentences, or words that join requests. */
export function looksMultiPart(text: string): boolean {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((sentence) => sentence.trim().split(/\s+/).length >= 3);
  return (
    sentences.length >= 2 ||
    /\b(?:also|moreover|additionally|as well as|plus|and then|on top of that|furthermore)\b/i.test(
      text,
    )
  );
}

/** Publishing, domains and questions about them: nothing on the site changes. */
const ASK_RE =
  /\b(?:publish(?:ed|ing)?|go(?:es|ing)? live|is (?:it|my (?:site|website)) (?:live|online|published)|domain|dns|nameservers?|how (?:many|much|do i|does)|what (?:is|are|does)|why (?:is|does|did))\b/i;

/** CHAT-RELIABILITY-PLAN R2.4: the owner asks how the site looks; the same one-time check runs, even with nothing changed. */
export const LOOK_REQUEST_RE =
  /\b(?:how (?:does|do|will) (?:it|my (?:site|website|page)|the (?:site|website|page|design)) look|(?:check|review|look at|see) (?:how )?(?:it|my (?:site|website|page)|the (?:site|website|page|design)) (?:looks?|on (?:mobile|phones?|desktop))|(?:looks?|look) (?:good|ok|okay|right|fine) on (?:mobile|phones?|desktop))\b/i;

/** A short go-ahead ("yes", "ok, do it", "try again"): it answers the AI's last offer, so it belongs to the lane
 * of the turn that made the offer, not to the classifier (which reads a bare "yes" as a question). */
const CONFIRMATION_RE =
  /^(?:(?:yes|yeah|yep|yup|sure|ok(?:ay)?|alright|fine|please|pls|go ahead|go for it|do it|do that|let'?s do it|sounds good|perfect|great|try again|retry|again|continue|carry on|proceed)[\s,.!]*){1,4}(?:please|pls|thanks|thank you)?[\s.!]*$/i;

export function isConfirmation(text: string): boolean {
  return CONFIRMATION_RE.test(text.trim());
}

/** CHAT-RELIABILITY-PLAN R3.1: something on the site looks wrong or missing. That needs the build tools (a missing
 * section or page can't be fixed with small edits). */
const BROKEN_RE =
  /\b(?:blank|broken|empty (?:page|site|screen)|(?:page|site|website|screen|preview) (?:is |looks |seems )?empty|(?:is|are|looks?|seems?) empty|missing|disappeared|vanished|(?:not|isn'?t|aren'?t|nothing(?: is)?) (?:showing|show(?:ing)? up|rendering|loading|visible|there)|(?:doesn'?t|don'?t|does not|do not) (?:show|appear|load|render|work)|(?:isn'?t|is not|aren'?t|stopped) working|(?:can'?t|cannot|can not) see|no (?:components?|sections?|content)|nothing (?:on|in) (?:the|my) (?:page|site|website|screen))\b/i;
/** Publishing, domains and billing: "my domain isn't working" is still a question, not a broken page. */
const OPERATIONS_RE =
  /\b(?:publish(?:ed|ing)?|live|domain|dns|nameservers?|emails?|payments?|billing|credits?|subscription|plan)\b/i;

/** A clear change to one thing ("make the button green", "fix the typo"): most requests. */
const EDIT_RE =
  /\b(?:change|make|set|update|replace|swap|fix|remove|delete|hide|add|move|use|put|rename|rewrite|shorten|lengthen|translate|bigger|smaller|bold|darker|lighter|colou?r|font|text|image|photo|picture|button|heading|headline|title|background|link|phone|email|address|hours|price|typo|spelling)\b/i;

export interface RouteInput {
  text: string;
  /** The owner pointed at parts of the page. */
  pointed: boolean;
}

/** PRICING-PLAN P5.4: a question about prices, credits or the plan ("how much is a redesign?"). Checked before
 * the design words, so asking what a redesign costs doesn't start one. */
const PRICE_QUESTION_RE =
  /^(?:how much|how many credits|what(?:'s| is| does| do| are| happens)|is (?:it|a|there)|do i|can i|will i|why (?:was|did|am|do)|when do)\b.{0,120}\b(?:cost|costs|price|prices|credits?|pay|paid|charge[ds]?|plan|billing|subscription|refund|top[ -]?up|run out)\b/i;

/** Q2.1, rules first: only clear cases get a kind here; `null` means ask the router. */
export function laneByRules({ text, pointed }: RouteInput): RequestKind | null {
  const trimmed = text.trim();
  if (PRICE_QUESTION_RE.test(trimmed)) {
    return 'ask';
  }
  // APP-INTENT-PLAN AD6: "add a shop", "let customers order online": setting up a store is build work.
  if (BUILD_RE.test(trimmed) || asksForNewPageOrSection(trimmed) || asksForStore(trimmed)) {
    return 'build';
  }
  if (!pointed && BROKEN_RE.test(trimmed) && !OPERATIONS_RE.test(trimmed)) {
    return 'build';
  }
  // R2.4: "how does it look on mobile?" is answered by the visual check, which runs in the build lane.
  if (LOOK_REQUEST_RE.test(trimmed)) {
    return 'build';
  }
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (ASK_RE.test(trimmed) && !(pointed && EDIT_RE.test(trimmed))) {
    return 'ask';
  }
  if (pointed || (EDIT_RE.test(trimmed) && words <= 30)) {
    return 'quick';
  }
  return null;
}

/** The classifier's one-word answer, read leniently. */
export function parseLane(answer: string): RequestKind | null {
  const match = /\b(quick|build|ask)\b/i.exec(answer);
  return match ? (match[1]!.toLowerCase() as RequestKind) : null;
}

/** One thing the owner asked for, and what kind of request it is (FOLLOW-THROUGH-PLAN T2.1). */
export interface RouteRequest {
  title: string;
  lane: RequestKind;
}

/** CHAT-BUILDER-PLAN Y2.1: the router splits a message into its requests, each with its lane. Unclear and
 * multi-part messages come here; any language works. */
export const ROUTER_PROMPT = `You route a small-business website owner's chat message. List each separate thing it asks for, in the owner's words (under 60 characters each), with the lane it needs:
quick: a specific change to existing content or style (text, a colour, a size, an image, contact details, the site's colours or fonts, removing a section), or a small data change (a product or other row, one field, who can see a table)
build: design work: a redesign, "make it look better", a new page or section, several sections at once, adding a shop or online ordering, a new kind of data the site shows (a menu, team, listings, events), or something on the site looks wrong, broken, blank or missing
ask: a question (including prices, credits or the plan), publishing, domains, or anything that doesn't change the website
A complaint that something wasn't done or is still wrong ("why didn't you…", "you forgot…", "where is the…", "still not…") asks for it to be done now: give the lane that work needs, not ask.
Nothing asked (thanks, hello): {"requests":[]}
Answer with JSON only, no other text: {"requests":[{"title":"…","lane":"quick"}]}`;

const LANE_ORDER = ['build', 'quick', 'ask'] as const;

/** The router's answer, read leniently: JSON with requests, or a bare lane word. The message's lane is the
 * biggest one any request needs; null when the answer can't be read. */
export function parseRoute(answer: string): { lane: RequestKind; requests: RouteRequest[] } | null {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  if (json) {
    try {
      const parsed = JSON.parse(json) as { requests?: unknown };
      const requests = (Array.isArray(parsed.requests) ? parsed.requests : [])
        .map((item) => item as { title?: unknown; lane?: unknown })
        .filter(
          (item): item is RouteRequest =>
            typeof item.title === 'string' &&
            item.title.trim().length > 0 &&
            (LANE_ORDER as readonly unknown[]).includes(item.lane),
        )
        .slice(0, 8)
        .map((item) => ({ title: item.title.trim().slice(0, 80), lane: item.lane }));
      const lane = LANE_ORDER.find((candidate) => requests.some((item) => item.lane === candidate));
      if (lane) {
        return { lane, requests };
      }
      // Read fine, nothing asked ("thanks!"): a reply, which is a question turn.
      if (Array.isArray(parsed.requests) && parsed.requests.length === 0) {
        return { lane: 'ask', requests: [] };
      }
    } catch {
      // Not JSON after all: fall through to a bare lane word.
    }
  }
  const lane = parseLane(answer);
  return lane ? { lane, requests: [] } : null;
}

/**
 * How a message with no open checklist is routed: a lane straight from the word rules when they're sure, or
 * `router` (the utility model's call). Follow-ups ("why didn't you…") and multi-part messages always go to the
 * router: the rules would act on one word ("add") and miss the rest. Shared by the runner and the routing test set
 * (CHAT-BUILDER-PLAN Y1.6), so the test measures what owners actually get.
 */
export function rulesOrRouter(input: RouteInput): RequestKind | 'router' {
  const { text } = input;
  if (
    FOLLOW_UP_RE.test(text) ||
    (!input.pointed && looksMultiPart(text)) ||
    !looksEnglish(text) ||
    // "fix the typo and publish": an edit and an ask-lane word together; the rules would only hear "publish".
    (ASK_RE.test(text) && EDIT_VERB_RE.test(text) && !text.trim().endsWith('?'))
  ) {
    return 'router';
  }
  return laneByRules(input) ?? 'router';
}

/** An instruction to change something (not just a mention of a thing on the site). */
const EDIT_VERB_RE =
  /\b(?:change|make|set|update|replace|swap|fix|remove|delete|hide|add|move|rename|rewrite)\b/i;

/** Common English words. The word rules are English: a message in another language goes to the router, which reads
 * any language (CHAT-BUILDER-PLAN Y5.6). Words shared with other languages ("a", "me", "no") don't count. */
const ENGLISH_WORD_RE =
  /\b(?:the|an|my|our|your|to|of|in|on|for|and|is|are|it|this|that|with|please|can|you|we|what|who|how|why|from|at|be|does|did|should|would|could|there|has|have)\b/i;

export function looksEnglish(text: string): boolean {
  return text.trim().split(/\s+/).length < 3 || ENGLISH_WORD_RE.test(text);
}

/** PRICING-PLAN P2.6: the whole site in a new direction. Anything narrower in the build lane is a section or page. */
const REDESIGN_RE = new RegExp(
  [
    're-?design|rebuild|revamp|overhaul|makeover|face-?lift|from scratch|start over|surprise me',
    'new (?:look|design|style|theme|direction)',
    `(?:whole|entire|complete(?:ly)?|full) (?:site|website|design|look|redesign)${NOT_JUST_STYLE}`,
    'best[- ]looking',
    '(?:site|website|it|design) (?:looks?|looking) (?:bad|ugly|boring|dated|old|off|terrible|plain|cheap|generic|bland|amateur)',
    "(?:don'?t|do not) (?:really )?like (?:it|this|that|the (?:site|website|design|look))",
    'hate (?:it|this|that|the (?:site|website|design|look))',
    '(?:make|making) (?:it|the (?:site|website|design)|my (?:site|website)) (?:look )?(?:better|nicer|modern|beautiful|pretty|professional|premium|stunning|amazing|good)',
    '(?:update|change|redo|refresh|improve|rework|modernis|moderniz)\\w* (?:the |my |this |our )?(?:(?:whole |entire |overall )?(?:design|look)|(?:whole |entire |overall )style)',
    '(?:redo|refresh|improve|rework|modernis|moderniz)\\w* (?:the |my |this |our )?(?:whole |entire )?(?:site|website)',
  ]
    .map((part) => `(?:${part})`)
    .join('|')
    .replace(/^/, '\\b(?:')
    .concat(')\\b'),
  'i',
);

/** PLAN-MODE-PLAN PM2: a new kind of data or backend feature on a built site ("add a menu people can browse", "let
 * customers book", "I need a database for my listings"). */
const BACKEND_FEATURE_RE =
  /\b(?:add|create|make|build|need|want|set up|setup|start|turn (?:it|this|my (?:site|website)) into|let (?:customers|people|visitors|clients|buyers))\b(?:\s+[\w'&-]+){0,6}?\s+(?:database|backend|tables?|collections?|catalog(?:ue)?|listings?|menu|team|portfolio|events?|blog|products|inventory|orders?|order online|bookings?|book|appointments?|reservations?|accounts?|logins?|sign ?ups?|members?(?:hip)?|dashboard)\b/i;

/** BUILDER-ENHANCEMENTS EN15: words that can bring new behavior (a store, payments, bookings, sign-in, members, a
 * database, uploads, chat). */
const FEATURE_WORD_RE =
  /\b(?:stores?|shop|cart|checkout|payments?|sell(?:ing)?|bookings?|appointments?|reservations?|sign ?(?:in|up)|log ?in|logins?|accounts?|members?(?:hip)?|users?|database|backend|records?|collections?|uploads?|dashboard|portal|chat|messaging|real[ -]?time|subscriptions?|tickets?|donations?|marketplace|auctions?|apps?|interactive|workflows?|inventory|orders?)\b/i;

/** BUILD-REVIEW: behavior no list of features names ("Send SMS alerts to customers", "remind people the day before",
 * "let staff export a report"): owners ask for very different things, and an unfamiliar request is exactly the one
 * the requirement guard must see. */
const BEHAVIOR_RE =
  /\b(?:send(?:s|ing)?|notif(?:y|ies|ications?)|alerts?|remind(?:s|ers?)?|sms|text messages?|whatsapp|automatic(?:ally)?|automat(?:e|es|ion)|integrat(?:e|ion|ions)|sync(?:s|ing)?|webhooks?|api|schedul(?:e|es|ing)|calendars?|track(?:s|ing|er)?|calculat(?:e|es|or|ion)|quiz(?:zes)?|games?|polls?|voting|surveys?|ratings?|comments?|import(?:s|ing)?|export(?:s|ing)?|invoices?|loyalty|rewards?|referrals?|coupons?|discount codes?|gift cards?|newsletters?|subscribe)\b|\bwhen (?:someone|somebody|a (?:customer|client|visitor|user|member)|people|customers|visitors)\b|\b(?:let|allow|enable) (?:customers|clients|people|visitors|users|members|staff|guests|me|them)\b/i;

/** EN15: a message that may ask for new behavior. Only such a message gets the requirement assessment (a utility
 * call); "make the button green" doesn't pay for one. */
export function asksForFeature(text: string): boolean {
  return (
    FEATURE_WORD_RE.test(text) ||
    BEHAVIOR_RE.test(text) ||
    BACKEND_FEATURE_RE.test(text) ||
    scanFeatureIntents(text).intents.length > 0
  );
}

/**
 * PM2: a build-lane request on a built project that gets a plan first, like a first build: a store, a new kind of data,
 * a redesign, or two or more pieces of build work. One new section or page doesn't. Pointing at the page means a
 * scoped edit, never a plan.
 */
export function wantsPlan({ text, pointed }: RouteInput, buildRequests: number): boolean {
  if (pointed) {
    return false;
  }
  const trimmed = text.trim();
  return (
    asksForStore(trimmed) ||
    BACKEND_FEATURE_RE.test(trimmed) ||
    REDESIGN_RE.test(trimmed) ||
    buildRequests >= 2
  );
}

/** Words that narrow a request to one section or page ("the hero", "this section", "a new page"). */
const SCOPED_RE =
  /\b(?:this|that|the|one|a|an|another|new) (?:[\w'-]+ ){0,2}(?:section|page|hero|header|footer|banner|gallery|testimonials?|pricing|faq|menu|form)\b/i;

/**
 * P2.6: what a build-lane message costs. When in doubt it's the cheaper `section`: a price the owner didn't expect
 * should only ever be lower.
 */
export function buildAction({ text, pointed }: RouteInput): 'section' | 'redesign' {
  const trimmed = text.trim();
  if (pointed || SCOPED_RE.test(trimmed)) {
    return 'section';
  }
  return REDESIGN_RE.test(trimmed) ? 'redesign' : 'section';
}
