import { z } from 'zod';
import { ASSISTANT_PRODUCT_NAME } from '../brand';

/**
 * CAPABILITIES-PLAN CB1: what a project can do beyond pages, each off until the owner (⌘K in the project panel) or the
 * AI (`enable_capability`) turns it on. One list for the panel, the picker, the API, the agent's tool and its prompt.
 */
export const CAPABILITY_IDS = [
  'leads',
  'analytics',
  'seo',
  'chatbot',
  'database',
  'users',
  'files',
  'ai',
  'secrets',
  'store',
] as const;
export const CapabilityIdSchema = z.enum(CAPABILITY_IDS);
export type CapabilityId = z.infer<typeof CapabilityIdSchema>;

export interface CapabilityInfo {
  id: CapabilityId;
  label: string;
  /** What the owner reads in the picker: what it lets their project do. */
  summary: string;
  /** Extra words the picker matches ("login" finds Users). */
  keywords: readonly string[];
  /** Turned on with it: Users keep their data in the Database. */
  requires: readonly CapabilityId[];
  /** What the AI is told it unlocks and how to use it (the full API is in the backend reference). */
  forAgent: string;
}

export const CAPABILITIES: Record<CapabilityId, CapabilityInfo> = {
  leads: {
    id: 'leads',
    label: 'Leads',
    summary:
      'Everyone who fills in a form on your site, in one inbox, with an email for each new lead.',
    keywords: [
      'forms',
      'contact',
      'inquiries',
      'enquiries',
      'messages',
      'inbox',
      'crm',
      'customers',
    ],
    requires: [],
    forAgent:
      'Every <LeadForm> submission is saved as a lead the owner manages in Leads (status, notes, reply), with an email alert. Turn it on whenever the site has or gets a <LeadForm>.',
  },
  // ANALYTICS-SEO-PLAN AS3.1, AS4.1 (AS0.1): both turn on by themselves when a project is first published.
  analytics: {
    id: 'analytics',
    label: 'Analytics',
    summary:
      'Who visited your site, where they came from and what they did. No cookies. Starts when you publish.',
    keywords: [
      'visitors',
      'visits',
      'traffic',
      'stats',
      'statistics',
      'views',
      'sources',
      'reports',
    ],
    requires: [],
    forAgent:
      'Visits, visitors, page views, sources (Search & AI, Social, Other sites, Direct, Ads), countries, devices and actions (leads, calls, orders, sign-ups) from the live site. Answer "how many people visited" or "where do my leads come from" with get_analytics; never guess numbers. Nothing to build: the platform counts every live page.',
  },
  seo: {
    id: 'seo',
    label: 'SEO & AI search',
    summary:
      'How your site shows up on Google and in AI answers, with a checklist of fixes. Starts when you publish.',
    keywords: ['google', 'search', 'ranking', 'search console', 'meta', 'ai search', 'aeo', 'geo'],
    requires: [],
    forAgent:
      "Search titles and descriptions per page (site.json), share images, structured data, the sitemap and robots.txt are handled by the platform from site.json and the business details. Keep every page's title and description specific to that page and business.",
  },
  // ORNGBOT-CONNECT-PLAN OC2.7: the owner's own OrngBot, connected by signing in there; the agent can't turn it on.
  // Called "AI" until AI-KEYS-PLAN AK1 gave that name to AI inside the app. Not offered as a capability since
  // 2026-12-23 (`INTEGRATION_CAPABILITIES`).
  chatbot: {
    id: 'chatbot',
    label: 'Chatbot',
    summary:
      "A chat on your site that answers visitors from your pages, day and night, and sends you their details when it can't help.",
    keywords: [
      'chatbot',
      'chat',
      'assistant',
      'bot',
      'support',
      'faq',
      'answers',
      'customer service',
    ],
    requires: [],
    forAgent: `The chat popup from the owner’s own ${ASSISTANT_PRODUCT_NAME} account, connected under Integrations. Nothing to build.`,
  },
  database: {
    id: 'database',
    label: 'Database',
    summary: 'Tables your project reads and writes, like profiles, bookings, posts or a menu.',
    keywords: ['data', 'tables', 'records', 'collections', 'backend', 'cms', 'storage'],
    requires: [],
    forAgent:
      'Collections in app/schema.json (content the owner edits, or user-data visitors write, with rules), declarative actions in app/actions.json, useQuery/useRecords/useMutation/useAction/useLiveQuery (live updates included). The owner sees the tables in Cloud → Database.',
  },
  users: {
    id: 'users',
    label: 'Users',
    summary: 'Visitors sign up and sign in, with pages and data only they can see.',
    keywords: ['accounts', 'login', 'sign in', 'sign up', 'auth', 'members', 'profiles', 'roles'],
    requires: ['database'],
    forAgent:
      'Visitor accounts in app/auth.json (email sign-in, roles), useAuth()/<SignIn />, access:"signed-in" or roles on site.json pages, and user-data collections whose rules use auth.id.',
  },
  files: {
    id: 'files',
    label: 'File storage',
    summary: 'Visitors upload photos and documents, kept private to the right people.',
    keywords: ['upload', 'images', 'photos', 'attachments', 'documents', 'storage'],
    requires: ['users'],
    forAgent:
      'useUpload().upload(file, {collection, recordId}) for images, PDFs and text up to 1 MB; save the returned URL in a text, url or images field.',
  },
  // AI-KEYS-PLAN AK7.1: AI inside the owner's app (tasks in app/ai.json, useAI) and keys for their other tools, paid
  // from their credits. Every plan (AK0.1).
  ai: {
    id: 'ai',
    label: 'AI',
    summary:
      'Add AI to your app: write, summarise, sort and read photos. Paid from your credits, with keys for your other tools.',
    keywords: [
      'ai',
      'gpt',
      'openai',
      'llm',
      'generate',
      'summarize',
      'summarise',
      'classify',
      'vision',
      'api key',
      'artificial intelligence',
    ],
    requires: [],
    forAgent:
      'AI tasks run on the platform from the owner’s credits. Declare each task in app/ai.json (fixed instructions; inputs text, image and history; output "text" or typed fields; who may call it) and call it with useAI(\'task\').run({ text, image, history }). Use it whenever the app needs AI: writing, summarising, sorting, grading, reading a photo, a chat. A photo for the AI goes straight to useAI: no File storage, Users or Database unless the app also keeps it. Never an AI SDK, fetch or key in site code.',
  },
  secrets: {
    id: 'secrets',
    label: 'Secrets',
    summary: 'Keep API keys and passwords encrypted, never in your pages.',
    keywords: ['api key', 'keys', 'tokens', 'passwords', 'environment', 'env'],
    requires: [],
    forAgent:
      'Encrypted project secrets the platform uses (for example the store’s Stripe key); ask the owner for one with request_secret, never in chat.',
  },
  store: {
    id: 'store',
    label: 'Store',
    summary: 'Sell products with a cart, checkout and orders.',
    keywords: ['shop', 'ecommerce', 'products', 'cart', 'checkout', 'orders', 'payments', 'sell'],
    requires: ['database'],
    forAgent:
      'Products and categories collections, cart, checkout and orders through add_feature and the store islands.',
  },
};

/**
 * Capabilities no longer offered: nobody can turn one on, a project's files never imply it, and the picker, the
 * project panel and the AI don't show it, even on a project that had it on. STORE-REMOVAL-PLAN SX1 (2026-12-06): the
 * built-in store (none in production); orders come in as requests through a form, or a connected AI builds a shop
 * from records.
 */
export const RETIRED_CAPABILITIES: readonly CapabilityId[] = ['store'];

/**
 * EXTERNAL-BACKEND-PLAN EB6.17 (you, 2026-12-23): the chatbot is the owner's own account elsewhere, so it lives under
 * the project's Integrations beside Supabase and GitHub and is never offered as a capability. A connected project still
 * carries the id: it says the chat is on the site.
 */
export const INTEGRATION_CAPABILITIES: readonly CapabilityId[] = ['chatbot'];

/** What an AI is told about the chatbot: it can't connect one, only say where the owner does. */
export const CHATBOT_NOTE = `A chatbot on the site (a chat popup that answers visitors from its pages) isn't a capability: it's the owner's own ${ASSISTANT_PRODUCT_NAME} account, which only they can connect, under Integrations in the project. When they ask for one, tell them that; there is nothing to build. For AI inside the app use ai instead.`;

/** EXTERNAL-BACKEND-PLAN EB8: the capabilities our own backend is, which the owner's Supabase does instead while the
 * `builtInBackend` feature is off. */
export const BUILT_IN_BACKEND: ReadonlySet<CapabilityId> = new Set(['database', 'users', 'files']);

/** EB8.1: a project that already uses any of our own backend keeps all of it, whatever the switch says: its data and
 * its visitors are here. */
export function usesBuiltInBackend(project: {
  capabilities?: readonly CapabilityId[] | null;
  dataHomeId?: string | null;
}): boolean {
  return (
    Boolean(project.dataHomeId) ||
    (project.capabilities ?? []).some((id) => BUILT_IN_BACKEND.has(id))
  );
}

/** What a project may see and turn on: everything but the retired and the integrations. (`enabled` is kept for callers;
 * it no longer brings a retired one back.) */
export function offeredCapabilities(_enabled: readonly CapabilityId[] = []): CapabilityId[] {
  return CAPABILITY_IDS.filter(
    (id) => !RETIRED_CAPABILITIES.includes(id) && !INTEGRATION_CAPABILITIES.includes(id),
  );
}

/** The capabilities plus everything they need, in catalog order. */
export function withRequirements(ids: readonly CapabilityId[]): CapabilityId[] {
  const all = new Set<CapabilityId>();
  const add = (id: CapabilityId) => {
    if (all.has(id)) return;
    all.add(id);
    for (const required of CAPABILITIES[id].requires) add(required);
  };
  for (const id of ids) add(id);
  return CAPABILITY_IDS.filter((id) => all.has(id));
}

/** What the project's files already use: saving them turns these on, so the panel never hides what's in use. */
export function impliedCapabilities(files: ReadonlyMap<string, string>): CapabilityId[] {
  const found: CapabilityId[] = [];
  const schema = files.get('app/schema.json');
  if (schema && /"collections"\s*:\s*\{\s*"/.test(schema)) found.push('database');
  if (schema && /"products"\s*:/.test(schema)) found.push('store');
  if (files.has('app/auth.json')) found.push('users');
  const code = [...files]
    .filter(([path]) => /\.[jt]sx?$/.test(path))
    .map(([, content]) => content)
    .join('\n');
  // The kit's hook, not one the site wrote under the same name (an app on the owner's Supabase).
  if (
    /\{[^{}]*\buseUpload\b[^{}]*\}\s*from\s*['"]@orngpages\/site-kit['"]|\.useUpload\b/.test(code)
  )
    found.push('files');
  if (/<LeadForm\b/.test(code)) found.push('leads');
  // AK3.7: tasks in app/ai.json, or a useAI call, mean the app uses AI.
  const ai = files.get('app/ai.json');
  if (/\buseAI\b/.test(code) || (ai && /"tasks"\s*:\s*\{\s*"/.test(ai))) found.push('ai');
  // A retired one (the store, SX1) never comes back on by itself: a products list is just records.
  return withRequirements(found).filter((id) => !RETIRED_CAPABILITIES.includes(id));
}

/** The agent's capabilities block: what exists, what's on, and how to turn one on. */
export function capabilitiesNote(
  enabled: readonly CapabilityId[],
  available: readonly CapabilityId[],
): string {
  const line = (id: CapabilityId) => {
    const info = CAPABILITIES[id];
    const state = enabled.includes(id)
      ? 'ON'
      : available.includes(id)
        ? 'off'
        : 'not available on this account';
    return `- ${id} (${info.label}) [${state}]: ${info.summary} Unlocks: ${info.forAgent}`;
  };
  return [
    '## Project capabilities',
    'Pages and styling always work. Everything else is a capability, off until turned on. When the request needs one that is off, call enable_capability first (it turns on what it requires too), then build with it. Turn on only what the requested features need: a brochure site with a contact form needs only leads.',
    ...offeredCapabilities(enabled).map(line),
    CHATBOT_NOTE,
  ].join('\n');
}
