import { backendModeOf } from '@repo/shared/backend';
import {
  APP_SCHEMA_PATH,
  effectiveKind,
  isProductFirst,
  scanFeatureIntents,
} from '@repo/shared/app';
import type { ProjectEntity } from '../../database/entities';
import type { Lane } from '../runner/lanes';

/**
 * CLEAN-APPS-PLAN CL1.1: parts of the system prompt chosen by what the project is, one file each, so a brief can be
 * added, swapped or dropped by editing this list. A website's design brief (a distinct identity, a statement hero,
 * photos) made app screens cluttered marketing pages; apps get their own brief (a clean product UI). The choice
 * follows the project's saved kind, so it's the same on every turn and the prompt prefix stays cacheable. A website started as a store is its own kind
 * (EN16).
 */
export type ProjectKind = 'website' | 'store' | 'app' | 'mixed';

interface PromptFragment {
  /** The prompt file in this folder, without `.md`. */
  name: string;
  lanes: readonly Lane[];
  kinds: readonly ProjectKind[];
  /** Only for projects styled this way (BQ3.7); every project when left out. */
  styling?: 'css' | 'tailwind';
}

export const PROMPT_FRAGMENTS: readonly PromptFragment[] = [
  // Websites and public pages: a distinct identity per business, and the contact form kept (EN16).
  { name: 'design-website.v3', lanes: ['build'], kinds: ['website', 'mixed'] },
  // BUILDER-ENHANCEMENTS EN16/EN18: a store is product first: its home is the shop, with AddToCart and ShopSearch.
  { name: 'design-store.v1', lanes: ['build'], kinds: ['store'] },
  // App screens: calm, sparse and functional. The chat lane's small UI edits follow it too.
  { name: 'design-app.v3', lanes: ['build', 'quick'], kinds: ['app'] },
  // BUILDER-QUALITY-PLAN BQ7.3: a mixed project is a website with a few app screens (it starts from a website pack),
  // so it gets the website brief and only the app brief's rules for those screens, not both briefs whole.
  { name: 'design-app-screens.v2', lanes: ['build', 'quick'], kinds: ['mixed'] },
  // BUILDER-QUALITY-PLAN BQ3.7: Tailwind projects (new ones) style with classes on the theme's tokens.
  {
    name: 'styling-tailwind.v4',
    lanes: ['build', 'quick'],
    kinds: ['website', 'store', 'app', 'mixed'],
    styling: 'tailwind',
  },
];

/** Bump when a fragment file or this list changes; every run records it with its prompt version. v5 (BQ7.1): a new
 * site or app keeps its design pack's look (the briefs' direction lists are for redesigns and pack-less builds), and
 * Tailwind styling gives the type and spacing scale to match. v6 (BQ4.7–4.9): the app briefs name the two new looks,
 * pin a chat's message field to the bottom, centre the sign-in, and show a skeleton only before the first answer. v7
 * (PROTOTYPE-QUALITY-PLAN PQ5.6): a website's look is its theme, its home page composed from blocks (add_block). v8
 * (BUILDER-ENHANCEMENTS EN16): the form rule moves into the website brief, and a product-first store gets its own
 * short brief (home is the shop, AddToCart on every card, ShopSearch on the shop). */
export const FRAGMENTS_VERSION = 'fragments.v8';

/** What the project is, from its saved requirements. With only pages left once the owner went ahead without the
 * rest, a website. */
export function projectKind(project: Pick<ProjectEntity, 'intakeAnswers'>): ProjectKind {
  const intent = project.intakeAnswers.intent;
  const kind = effectiveKind(intent);
  // EN16: a website started as a store is product first: the store brief, not the landing-page one.
  const store =
    isProductFirst(intent) &&
    (intent?.requirements ?? []).some((requirement) => requirement.capabilities.includes('store'));
  return kind === 'website' && store ? 'store' : kind;
}

/** BUILDER-ENHANCEMENTS EN15: the project has data or asked for it (an app, a site with `app/schema.json`, which a store
 * has, or a requirement that needs more than pages). Only then does a turn get the app tools, the capabilities note
 * and the backend reference; a plain website's colour edit carries none of them (about 5k tokens a call). */
const APP_HOOK_RE = /\buse(?:Records|Record|Mutation|Action|Auth|Upload|LiveQuery|AI)\s*\(/;
/** AI-KEYS-PLAN AK8.1: a message asking for AI in the app ("add AI that writes descriptions") needs the app tools and
 * the capabilities note, where `ai` is explained. Upper-case "AI" only, so "said" and "aim" never match. */
export const AI_REQUEST_RE = /\b(?:AI|GPT|ChatGPT|LLM|OpenAI)\b/;

export function usesAppData(
  project: Pick<ProjectEntity, 'intakeAnswers'> & { capabilities?: readonly string[] | null },
  files: ReadonlyMap<string, string>,
  /** The owner's message this turn: one that plainly asks for a feature ("Add a shop") asks for the data with it,
   * even when the requirement call failed or saw nothing (a failed call leaves no capabilities). */
  request = '',
): boolean {
  // EXTERNAL-BACKEND-PLAN EB0.10: there the built-in data is only the owner's lists and leads.
  if (backendModeOf(files) === 'supabase') return files.has(APP_SCHEMA_PATH);
  const intent = project.intakeAnswers.intent;
  return (
    effectiveKind(intent) !== 'website' ||
    (project.capabilities ?? []).includes('ai') ||
    AI_REQUEST_RE.test(request) ||
    scanFeatureIntents(request).intents.some((feature) => feature.strength === 'explicit') ||
    files.has(APP_SCHEMA_PATH) ||
    // A project whose pages already use the app hooks, or with app files (a seed, sign-in), needs their reference: the
    // meal planner's follow-ups probed hook signatures by trial without it (2026-11-10).
    [...files].some(
      ([path, content]) =>
        path.startsWith('app/') || (path.startsWith('src/') && APP_HOOK_RE.test(content)),
    ) ||
    (intent?.requirements ?? []).some((requirement) =>
      requirement.capabilities.some((capability) => capability !== 'pages'),
    )
  );
}

/**
 * EXTERNAL-BACKEND-PLAN EB0.10: our own chat changes such a project's pages, not its backend. Said once, so it neither
 * tries nor builds a second one beside it.
 */
export const SUPABASE_PROJECT_NOTE = `This project's backend is the owner's own Supabase (sign-in, tables, files, functions). You change its pages, not its backend.
- Pages reach it with the client in src/lib/supabase.ts (import { supabase } from '@/lib/supabase'), on pages with "render": "app" in site.json. Table and column names are in src/lib/database.types.ts: use only those.
- Never add app/auth.json, app/actions.json or visitor data in app/schema.json, and never use useQuery, useMutation, useAuth or SignIn for what lives in Supabase.
- You can't change tables, access rules, sign-in settings, files under supabase/ or what a function does. When a request needs that, do the page part you can, then say in one sentence that the rest is done from the owner's connected AI app (Claude, ChatGPT and others), which can change this project's Supabase.`;

export function fragmentsFor(
  lane: Lane,
  kind: ProjectKind,
  styling: 'css' | 'tailwind' = 'css',
): string[] {
  return PROMPT_FRAGMENTS.filter(
    (fragment) =>
      fragment.lanes.includes(lane) &&
      fragment.kinds.includes(kind) &&
      (fragment.styling === undefined || fragment.styling === styling),
  ).map((fragment) => fragment.name);
}
