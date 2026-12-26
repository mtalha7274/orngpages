/**
 * DYNAMIC-SITES-PLAN §20.3, DY1.8: what a site may contain, as code. The AI (and the owner) must never write a backend
 * of their own (servers, API routes, SQL, Firebase or Supabase clients); the site's backend is the platform's:
 * `app/*.json` plus the kit. One source drives three things, so they can't drift:
 *
 * 1. the code store refuses writes to disallowed paths (`pathRefusal`), with a "use this instead" message;
 * 2. the build gate refuses disallowed imports and code (`importRefusal`, `BANNED_CODE`);
 * 3. the prompt's "How this site's backend works" section (`backend/src/code/app-reference.ts`).
 *
 * Content checks are guard rails, not the security boundary: that's the sandboxed preview, the prerender isolate and
 * RLS. Their job is to stop the model early with a message that points at the platform's way.
 */

import {
  type BackendMode,
  isBackendPlatformPath,
  isBackendFilePath,
  SUPABASE_MODULE,
  SUPABASE_CLIENT_PATH,
} from '../backend';

/** Modules site code may import; each maps to a global the vendor bundle provides. */
export const ALLOWED_MODULES = [
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  '@orngpages/site-kit',
] as const;

/**
 * BUILDER-ENHANCEMENTS EN8: the only third-party pages a site may frame, all through the kit's embeds
 * (`packages/site-components/src/kit/embeds.tsx`). Every site's CSP `frame-src` lists them (`site-host/csp.ts`, and
 * an exported copy's `_headers`); `script-src` never changes for them.
 */
export const EMBED_FRAME_ORIGINS = [
  'https://www.google.com',
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
  'https://calendly.com',
  'https://cal.com',
  'https://app.cal.com',
  // EN21: cal.com and app.cal.com redirect organization members to their org's host (`i.cal.com`, `<org>.cal.com`),
  // and `frame-src` is checked again on every redirect; without this the frame is blocked (checked in Chromium).
  'https://*.cal.com',
  'https://www.instagram.com',
] as const;

/** BUILDER-QUALITY-PLAN BQ3.4: the full lucide icon set, bundled per site (only the icons a site imports). */
export const ICON_MODULE = 'lucide-react';

export interface CodeRule {
  pattern: RegExp;
  message: string;
}

const DATA_INSTEAD =
  'Data lives in app/schema.json (collections and their fields) and pages read it with useQuery / useRecord from @orngpages/site-kit';
/** Exported so a project without a store isn't told of its islands (`backend/src/code/app-reference.ts`). */
export const STORE_INSTEAD =
  'Carts, checkout and orders come from the store kit (<CartButton>, <Cart>, <Checkout>)';

/**
 * Things site code must never do. Checked on source text with comments stripped. The first group is the original
 * C3.3 list (no network, storage, eval, embeds); the second keeps the AI from writing its own backend.
 */
export const BANNED_CODE: readonly CodeRule[] = [
  { pattern: /dangerouslySetInnerHTML/, message: 'dangerouslySetInnerHTML is not allowed' },
  { pattern: /\beval\s*\(/, message: 'eval() is not allowed' },
  { pattern: /\bnew\s+Function\b/, message: 'new Function() is not allowed' },
  {
    pattern: /\bfetch\s*\(/,
    message: `fetch() is not allowed. ${DATA_INSTEAD}; forms use <LeadForm>`,
  },
  {
    pattern: /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/,
    message: 'Network requests are not allowed',
  },
  {
    pattern: /\b(?:document\.cookie|localStorage|sessionStorage|indexedDB)\b/,
    message: `Cookies and browser storage are not allowed. ${STORE_INSTEAD}, which keep the cart for you`,
  },
  { pattern: /\bimport\s*\(/, message: 'Dynamic import() is not allowed' },
  {
    pattern: /<(?:script|iframe|object|embed)\b/i,
    message:
      'Script, iframe, object and embed tags are not allowed. Embeds come from the kit: <MapEmbed> (Google Maps), <VideoEmbed> (YouTube, Vimeo), <BookingEmbed> (Calendly, Cal.com), <InstagramEmbed>, <ReviewsLink>; forms use <LeadForm>',
  },
  {
    pattern: /\b(?:window\.(?:parent|top|opener)|postMessage)\b/,
    message: 'Talking to other windows is not allowed',
  },
  { pattern: /javascript:/i, message: 'javascript: URLs are not allowed' },
  { pattern: /__ORNGPAGES_/, message: 'Internal globals are off limits' },
  // AI-KEYS-PLAN AK3.8: an AI key in site code would be public. The site's own AI needs no key.
  {
    pattern: /\bopk_(?:live|test)_[A-Za-z0-9]{8,}/,
    message:
      "An AI key never goes in site code, where anyone can read it. The site's AI runs through useAI with a task in app/ai.json; secret keys are only for the owner's own servers",
  },
  // DY1.8: no backend of its own.
  {
    pattern: /\bprocess\.env\b/,
    message:
      'Sites have no server or environment variables. Keys for connected services are added by the owner in Settings, never in code',
  },
  { pattern: /\brequire\s*\(\s*['"`]/, message: 'require() is not allowed; use import' },
  {
    // Upper case only, so marketing copy ("Select a time from…") never trips it.
    pattern:
      /\b(?:SELECT\s[^;'"`]*?\sFROM\s|INSERT\s+INTO\s|CREATE\s+TABLE\s|DELETE\s+FROM\s|UPDATE\s+\w+\s+SET\s)/,
    message: `SQL is not allowed in site code. ${DATA_INSTEAD}`,
  },
];

/**
 * EXTERNAL-BACKEND-PLAN EB3.1: the same rules for a project whose backend is the owner's Supabase. What a site may do
 * in the browser stays as it is; only the way to data, sign-in and server work changes, so the messages do too.
 */
const SUPABASE_INSTEAD =
  "Data, sign-in and files live in this project's own Supabase: read and write them with the client in src/lib/supabase.ts (import { supabase } from '@/lib/supabase')";
const FUNCTION_INSTEAD =
  "Work that needs a secret or a server goes in a Supabase function (supabase/functions/<name>/index.ts, put live with deploy_function) and is called with supabase.functions.invoke('<name>')";

const SUPABASE_CODE_MESSAGES: readonly [part: string, message: string][] = [
  ['fetch', `fetch() is not allowed in the browser. ${SUPABASE_INSTEAD}. ${FUNCTION_INSTEAD}`],
  [
    'localStorage',
    'Cookies and browser storage are not allowed. The Supabase client keeps the visitor signed in; everything else goes in a table',
  ],
  [
    'process',
    `The site runs in the browser: it has no environment variables. ${FUNCTION_INSTEAD}, which reads secrets with Deno.env.get`,
  ],
  [
    'SELECT',
    `SQL doesn't go in site code. ${SUPABASE_INSTEAD}; change tables and access rules with change_database`,
  ],
];

const SUPABASE_BANNED_CODE: readonly CodeRule[] = BANNED_CODE.map((rule) => {
  const swap = SUPABASE_CODE_MESSAGES.find(([part]) => rule.pattern.source.includes(part));
  return swap ? { pattern: rule.pattern, message: swap[1] } : rule;
});

/** What a project's own site code must never do, for its backend. */
export function bannedCode(backend: BackendMode = 'built-in'): readonly CodeRule[] {
  return backend === 'supabase' ? SUPABASE_BANNED_CODE : BANNED_CODE;
}

/** Package names models reach for, and the platform's way instead. Anything else outside `ALLOWED_MODULES` gets the
 * generic message. */
const IMPORT_INSTEAD: readonly { pattern: RegExp; instead: string }[] = [
  {
    pattern:
      /^(?:firebase|firebase-admin|@firebase\/.*|@supabase\/.*|supabase|appwrite|pocketbase|@prisma\/.*|prisma|drizzle-orm.*|mongoose|mongodb|pg|mysql2?|sqlite3?|better-sqlite3|redis|ioredis|@vercel\/(?:kv|postgres|blob))$/,
    instead: `This site already has a database. ${DATA_INSTEAD}. Don't connect another backend`,
  },
  {
    pattern:
      /^(?:express|fastify|koa|hono|@hapi\/.*|next(?:\/.*)?|@nestjs\/.*|http|https|node:.*|fs|path|child_process|crypto|os|net)$/,
    instead:
      'Sites have no server code. Their backend is the platform: data in app/schema.json, and the store, forms and emails from the kit',
  },
  {
    pattern: /^(?:axios|ky|got|node-fetch|swr|@tanstack\/.*|graphql.*|@apollo\/.*|socket\.io.*)$/,
    instead: `Sites don't call APIs from the browser. ${DATA_INSTEAD}`,
  },
  {
    pattern: /^(?:stripe|@stripe\/.*|@paypal\/.*)$/,
    instead: `${STORE_INSTEAD}; the owner connects Stripe in Settings, never in code`,
  },
  {
    // BUILDER-QUALITY-PLAN BQ3.3: shadcn/ui's packages. The components are the project's own files, built on the browser.
    pattern:
      /^(?:@radix-ui\/.*|radix-ui|sonner|vaul|cmdk|@headlessui\/.*|class-variance-authority|clsx|tailwind-merge)$/,
    instead:
      "The UI components are this project's own files in src/components/ui (Dialog, Sheet, DropdownMenu, Tabs, Select, Tooltip; `toast` from ../components/ui/sonner), and cn, cva and Slot come from @orngpages/site-kit",
  },
  {
    // BQ8.2: motion is CSS here.
    pattern: /^(?:framer-motion|motion|motion\/.*|react-spring|@react-spring\/.*|gsap|aos)$/,
    instead:
      'Motion is CSS: `reveal` fades a block in as it scrolls into view, and Tailwind transitions do hover and state changes',
  },
  {
    // BUILDER-QUALITY-PLAN BQ1.4: a font from Google Fonts, the way a normal project adds one.
    pattern: /^(?:https?:)?\/\/fonts\.(?:googleapis|gstatic)\.com\//,
    instead:
      'Fonts come from theme.json: pick the heading and body font with update_theme (about 40 Google Fonts are available)',
  },
  {
    pattern: /^(?:openai|@anthropic-ai\/.*|@ai-sdk\/.*|ai)$/,
    instead:
      // AI-KEYS-PLAN AK8.3.
      "AI runs on the platform: declare a task in app/ai.json and call it with useAI('task') from @orngpages/site-kit (turn on the ai capability first)",
  },
];

const SUPABASE_IMPORT_INSTEAD: readonly { pattern: RegExp; instead: string }[] = [
  {
    pattern: /^(?:@supabase\/.*|supabase|npm:.*|jsr:.*|https?:.*)$/,
    instead: `Site code uses ${SUPABASE_MODULE} through ${SUPABASE_CLIENT_PATH}. ${FUNCTION_INSTEAD}; other packages are fine there`,
  },
  {
    pattern: /^(?:stripe|@stripe\/.*|@paypal\/.*|openai|@anthropic-ai\/.*|@ai-sdk\/.*|ai|resend)$/,
    instead: `${FUNCTION_INSTEAD}. It's never called from the page, where its key would be public`,
  },
  {
    pattern:
      /^(?:firebase|firebase-admin|@firebase\/.*|appwrite|pocketbase|@prisma\/.*|prisma|drizzle-orm.*|mongoose|mongodb|pg|mysql2?|sqlite3?|better-sqlite3|redis|ioredis|axios|ky|got|node-fetch|swr|@tanstack\/.*|graphql.*|@apollo\/.*|socket\.io.*|express|fastify|koa|hono|@hapi\/.*|next(?:\/.*)?|@nestjs\/.*|node:.*)$/,
    instead: `${SUPABASE_INSTEAD}. ${FUNCTION_INSTEAD}`,
  },
];

/** Why an import isn't allowed, with the platform's way instead; null when it is. Relative imports are always fine. */
export function importRefusal(specifier: string, backend: BackendMode = 'built-in'): string | null {
  if (
    (backend === 'supabase' && specifier === SUPABASE_MODULE) ||
    (ALLOWED_MODULES as readonly string[]).includes(specifier) ||
    specifier === ICON_MODULE ||
    // BQ3.3: `@/components/ui/button` is the site's own `src/components/ui/button`.
    specifier.startsWith('@/') ||
    specifier.startsWith('.') ||
    specifier.startsWith('/')
  ) {
    return null;
  }
  if (backend === 'supabase') {
    const supabase = SUPABASE_IMPORT_INSTEAD.find((entry) => entry.pattern.test(specifier));
    if (supabase) return `"${specifier}" can't be imported. ${supabase.instead}.`;
  }
  const hint = IMPORT_INSTEAD.find((entry) => entry.pattern.test(specifier));
  return hint
    ? `"${specifier}" can't be imported. ${hint.instead}.`
    : `"${specifier}" can't be imported. Sites can only import react, @orngpages/site-kit, lucide-react (icons) and their own files.`;
}

/** Paths that would start a backend of its own, refused at write time with the platform's way instead. */
export const BANNED_PATHS: readonly CodeRule[] = [
  {
    pattern:
      /^(?:src\/)?(?:pages\/api|app\/api|api|server|backend|functions|netlify\/functions|supabase|firebase|prisma|database|db|migrations)(?:\/|$)/,
    message: `Sites have no server code or API routes. ${DATA_INSTEAD}; ${STORE_INSTEAD}`,
  },
  {
    pattern: /(?:^|\/)\.env(?:\..*)?$/,
    message:
      'Sites have no environment files. Keys for connected services are added by the owner in Settings',
  },
  {
    pattern: /\.(?:sql|prisma)$/,
    message: `SQL and database schemas don't go in files. ${DATA_INSTEAD}`,
  },
  {
    pattern:
      /(?:^|\/)(?:Dockerfile|docker-compose\.ya?ml|vercel\.json|netlify\.toml|firebase\.json|middleware\.ts|server\.(?:ts|js)|wrangler\.toml)$/,
    message: 'Sites are hosted by the platform; server and hosting config has no effect here',
  },
  {
    pattern: /^app\/(?!(?:schema|settings|auth|actions|seed|data|ai)\.json$)/,
    message:
      'app/ holds schema.json, settings.json, auth.json, actions.json and ai.json (validated platform configuration), and seed.json (preview samples)',
  },
];

/** Generated files in the tree (DY2.7) that read like files but are rebuilt each time. */
export const GENERATED_FILES: readonly { path: string; message: string }[] = [
  {
    path: 'APP.md',
    message: 'APP.md is generated from app/schema.json and the store settings; edit those instead',
  },
  { path: 'app.d.ts', message: 'app.d.ts is generated from app/schema.json; edit that instead' },
];

const SUPABASE_PATHS_NOTE = `Under supabase/ only functions are yours to write: supabase/functions/<name>/index.ts (lowercase names) and code they share in supabase/functions/_shared/. ${FUNCTION_INSTEAD}. Tables and access rules change with change_database`;

const SUPABASE_BANNED_PATHS: readonly CodeRule[] = [
  { pattern: /^supabase\//, message: SUPABASE_PATHS_NOTE },
  {
    pattern: /\.(?:sql|prisma)$/,
    message:
      'SQL files are written by the platform after a change ran. Change tables and access rules with change_database',
  },
  {
    pattern: /(?:^|\/)\.env(?:\..*)?$/,
    message:
      'Projects have no environment files. The owner saves keys on the Secrets page, and functions read them with Deno.env.get',
  },
  ...BANNED_PATHS.map((rule) =>
    rule.message.includes(DATA_INSTEAD)
      ? { pattern: rule.pattern, message: `${SUPABASE_INSTEAD}. ${FUNCTION_INSTEAD}` }
      : rule,
  ),
];

/** Paths a project's own files can't have, for its backend. */
export function bannedPaths(backend: BackendMode = 'built-in'): readonly CodeRule[] {
  return backend === 'supabase' ? SUPABASE_BANNED_PATHS : BANNED_PATHS;
}

/** Why a file can't be written at `path`, or null. Notes (`.md`) can go anywhere except over generated files. */
export function pathRefusal(path: string, backend: BackendMode = 'built-in'): string | null {
  if (backend === 'supabase') {
    if (isBackendPlatformPath(path)) {
      return path.startsWith('supabase/migrations/')
        ? 'A database change that ran is history and stays as it is. Change tables and access rules with change_database'
        : `${path} is written by the platform for this project's Supabase`;
    }
    if (isBackendFilePath(path)) return null;
  }
  const generated = GENERATED_FILES.find((entry) => entry.path === path);
  if (generated) {
    return generated.message;
  }
  if (path.endsWith('.md')) {
    return null;
  }
  return bannedPaths(backend).find((rule) => rule.pattern.test(path))?.message ?? null;
}

/**
 * PLAN-MODE-PLAN PM9: how much sample content a project starts with, and how much an "add more" request adds. One
 * source for the backend section of the prompt (`app-reference.ts`) and the store's next step (`add_feature`), so
 * every model sizes a shop the same way: like a real one, not a fixed eight categories with one product each.
 */
export const SAMPLE_RULES = [
  "For a first-build MVP, a new menu or public list the owner gave nothing for gets 3 to 6 representative sample records in total (a shop is fuller: its own count is in the store steps), with typical prices where relevant, added in one add_records call with sample: true. Use only the categories needed by those records; never add empty categories. Keep all records the owner supplied or explicitly requested. More samples and categories can be added in follow-ups. Never put made-up visitor accounts, profiles, matches or messages on the live app: an app's go in app/seed.json, the preview's samples.",
  'When the owner asks for more ("add products", "add 20 GPUs"), add the number they ask for. With no number, add 4 to 6 to each category they named, or to every category, never just one per category. One add_records call takes up to 100 rows, so one call per category is enough.',
  'Photos: batch relevant results with count set to how many you need (up to 24 a search), then reuse those results. First builds allow at most two searches. Use a designed placeholder if a suitable image is unavailable; do not delay the working UI to search again.',
] as const;
