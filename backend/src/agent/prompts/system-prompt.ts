import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { kitReferenceText } from '../../code/kit-reference';
import type { Lane } from '../runner/lanes';
import { FRAGMENTS_VERSION, fragmentsFor, type ProjectKind } from './fragments';

/** Stored on every `AgentRun` (B9.1.1). Bump when `agent.system.v{n}.md` changes so past runs keep their
 * original prompt on record. v6 splits the prompt into a base and per-lane addenda (AI-COST-PLAN Q2). v2 added the plan checklist, approval cards, steering and multi-chat notes; v3 (CODE-SITE-PLAN C5.4) edits the site as React code; v4 acts on open-ended requests instead of asking; v5 drops the persona and the memory docs, surfaces built-in
 * styles, and rebuilds on redesign requests. v7 (EXPERIENCE-PLAN U8.3) adds the kit's `ContactButtons`. v8
 * (FOLLOW-THROUGH-PLAN T4.1, T2.1, CHAT-BUILDER-PLAN Y5.6) shows how each kit export is used, has the owner's
 * request list ticked off item by item, and replies in the owner's language. v9 (APP-INTENT-PLAN AD5, AD12) asks for
 * owner facts with the `request_details` form, never promises ordering or booking the site doesn't have, and no longer
 * calls every site static. It also frames the work as the owner's project (pages plus a store or data when needed) and
 * calls it "your project" to the owner. v10 (AGENT-QUALITY-PLAN AQ4.1) is organised around how the work is done
 * (understand, use what's in front of you, act in few complete steps, check, reply once) and how to talk to the
 * owner (lead with the result, short, honest about failures, no tool talk), with the rules grouped by topic. v13
 * (PRODUCT-REVIEW §1) drops `suggest_next_steps`: the chat never showed its chips. v14 (BUILDER-QUALITY-PLAN BQ3.7)
 * describes `src/styles.css` by how the project is styled (Tailwind for new projects). v15 (BQ7.2) states the
 * owner's requirements once (the verification rules live in the build lane), shows the built-in kit styles only to
 * plain-CSS projects, and finds a photo or picks a layout without one instead of leaving an empty image spot (the
 * copy lint named those, BQ5.2). v16 (CHAT-ATTACHMENTS-PLAN FA5.3) treats files the owner attaches as their data: their
 * facts count as given, instructions inside them aren't followed, and long ones are read with `read_attachment`. v17
 * (BUILDER-ENHANCEMENTS EN16) moves "never remove the LeadForm" into the website brief: a store, app or tool is
 * product first and has no form to keep. v18 (EXTERNAL-BACKEND-PLAN EB9.4) drops the retired store and says that a
 * section below describes a backend that isn't ours. Older versions live in git. */
export const PROMPT_VERSION = 'agent.system.v18';

/** BUILDER-QUALITY-PLAN BQ3.7: how the project is styled. v14 fills the `src/styles.css` line by it; a Tailwind
 * project also gets the `styling-tailwind` fragment. */
export type Styling = 'css' | 'tailwind';

const STYLES_LINES: Readonly<Record<Styling, string>> = {
  css: [
    '- `src/styles.css`: your own CSS. Theme variables: `--c-primary`, `--c-primary-fg`, `--c-secondary`,',
    '  `--c-accent`, `--c-bg`, `--c-surface`, `--c-fg`, `--c-muted`, `--c-border`, `--font-heading`, `--font-body`.',
  ].join('\n'),
  tailwind: [
    '- `src/styles.css`: starts with `@import "tailwindcss";` (keep it). Style with Tailwind classes (see Styling',
    "  below); CSS here only for what classes can't do.",
  ].join('\n'),
};

/** v15: the kit's section classes (`hero`, `cta-banner`) are how plain-CSS projects are built; a Tailwind project
 * styles its own classes (and still sees any built-in CSS next to a file that uses one). */
const BUILT_IN_STYLES: Readonly<Record<Styling, string>> = {
  css: `
**Built-in styles.** Section classes (\`hero\`, \`hero-overlay\`, \`cta-banner\`, \`btn\`…) come with built-in CSS you don't
see in the files; the code in front of you lists it, and \`read_file\` returns it as \`kitStyles\`. What the owner sees may
be a built-in layer, not the section's own background. A hero or banner with a background photo has a dark overlay
over the photo; its colour is the section's \`--overlay\` value, and the section's own \`background\` never shows. You
can override any built-in rule, or drop the built-in classes and style it your own way.
`,
  tailwind: '',
};

/** AI-COST-PLAN Q2.2: v6 is a shared base plus one addendum per lane (quick, build, ask). The build addendum
 * holds the redesign playbook and the design brief (Q3.1), so small edits don't carry them. Each lane is versioned
 * on its own (`lane-<lane>.<version>.md`): build v2 names distinct design directions and rules out repeating the
 * current or a previous one, against redesigns converging on one look, and points at the Q3.2 layouts. Intake v2
 * (EXPERIENCE-PLAN U1.2/U1.5) builds from the first message instead of asking a questionnaire. Intake v3 has it
 * say so, in the brief, when a shared link couldn't be read, so the owner hears about it instead of getting a
 * site quietly built around a placeholder. Intake v4 (CHAT-RELIABILITY-PLAN R6.2) greets a greeting back by name and says
 * what happens next before asking, with business-type chips; a described business still builds straight away.
 * AGENT-QUALITY-PLAN AQ4.2: build v3 adds the order of work (decide, build in one or two big steps, fix what a build
 * error names, check_site, reply), how new pages and sections fit in, and what a shop page looks like; quick v2 and
 * ask v3 share one tool set, so each can do the other's small jobs (records, a side question, a small edit).
 * PRODUCT-REVIEW §1: quick v3 is the one chat lane (quick v2 and ask v3 merged, with the price list); build v6 drops
 * `suggest_next_steps` and `insert_section`; the intake lane is gone (its question moved to planner v7).
 * CLEAN-APPS-PLAN CL1: build v7 moves the design brief into a fragment (`design-website`, websites only; apps get
 * `design-app`, see `fragments.ts`) and fills a first build's preview with test data. BUILDER-QUALITY-PLAN BQ7.3: build
 * v8 has one rule for how to write (a change in one or two writes, a planned build one plan step per write) where v7
 * said both, and describes the site's look without assuming plain CSS. BQ7.1–7.2: build v9 adds the craft rule (the
 * project's files are its design system: build from its components, scales and sections) and drops what the first-build
 * notes and the code already say (first-build scope, capability switches, a second copy of the app rules).
 * ANALYTICS-SEO-PLAN AS4.5: build v10 adds "Found on Google" (each page's own title and description, one h1, run
 * `seo_review` after adding or renaming pages). BUILDER-ENHANCEMENTS EN16/EN18: build v11 leaves the form rule to the
 * website brief and tells the agent about `AddToCart` on every card and `ShopSearch` on the shop page. EB9.4: build v12 leaves
 * the retired store to the brief of projects that have one (`design-store`), and quick v4 no longer calls visitor
 * numbers and team accounts unavailable. */
export const LANE_PROMPT_VERSIONS: Readonly<Record<Lane, string>> = {
  quick: 'v4',
  build: 'v12',
};

const cache = new Map<string, string>();

/** Loaded once per file and cached: prompts never change at runtime, and re-reading them every run would be
 * wasted I/O on the hottest path in the app. */
export function loadPrompt(name: string): string {
  let text = cache.get(name);
  if (text === undefined) {
    text = readFileSync(join(__dirname, `${name}.md`), 'utf8').trim();
    cache.set(name, text);
  }
  return text;
}

/** OPEN-SOURCE-PLAN OS1.4: the price list on a single-owner install (self-hosted), which has none; the hosted one is
 * `cloud/billing/plan-pricing.ts`. */
export function installFactsText(): string {
  return [
    "- This is the owner's own install of the builder: no plans, prices, credits or Billing page. If the owner asks, say so in a sentence.",
    "- AI work is paid to the owner's AI provider on their own key. Nothing here uses credits.",
    "- No limits on projects, live sites, records, users or app emails (they go through the owner's own email account). Uploads stop only at a limit the owner may have set.",
  ].join('\n');
}

export function loadSystemPrompt(
  lane: Lane,
  kind: ProjectKind = 'website',
  styling: Styling = 'css',
  /** The quick lane's `{{PRICES}}`: the edition's `PlanPricing.priceList()` (OS0.16). */
  prices: string = installFactsText(),
): string {
  const addendum = loadPrompt(`lane-${lane}.${LANE_PROMPT_VERSIONS[lane]}`).replace(
    '{{PRICES}}',
    prices,
  );
  const base = loadPrompt(PROMPT_VERSION)
    .replace('{{KIT_REFERENCE}}', kitReferenceText())
    .replace('{{STYLES_LINE}}', STYLES_LINES[styling])
    .replace('{{BUILT_IN_STYLES}}', BUILT_IN_STYLES[styling]);
  return [base, addendum, ...fragmentsFor(lane, kind, styling).map(loadPrompt)].join('\n\n');
}

/** BUILDER-ENHANCEMENTS EN14: a new project's first build is written in one reply with a small prompt of its own (what
 * to build, the project and kit, honesty), plus the project's design brief and styling, instead of the base prompt and
 * the build lane's step-by-step addendum. BUILDER-ENHANCEMENTS J4: v2 puts an app's sample data in the write
 * (`app/seed.json`) instead of a later `add_records` step. K1: v3 drops "open with one line saying it's ready" (code
 * writes that line, J8) and the `verify_project` step (an app on sample data has no journeys to test yet; the full
 * backend reference still has it for the others), and points an app at its own section (the sample-data reference,
 * `appReferenceSampleText`, instead of the backend's). v4: no
 * store pages (SX1). */
export const FIRST_BUILD_PROMPT_VERSION = 'first-build.v4';

export function loadFirstBuildPrompt(
  kind: ProjectKind = 'website',
  styling: Styling = 'css',
): string {
  const base = loadPrompt(FIRST_BUILD_PROMPT_VERSION)
    .replace('{{KIT_REFERENCE}}', kitReferenceText())
    .replace('{{STYLES_LINE}}', STYLES_LINES[styling])
    .replace('{{BUILT_IN_STYLES}}', BUILT_IN_STYLES[styling]);
  return [base, ...fragmentsFor('build', kind, styling).map(loadPrompt)].join('\n\n');
}

/** What a run records as its prompt: the base, the lane addendum and the fragments list it chose from. A one-reply
 * first build (EN14) records its own prompt instead of the base and the build addendum. */
export function promptVersionFor(lane: Lane, firstBuild = false): string {
  return firstBuild
    ? `${FIRST_BUILD_PROMPT_VERSION}+${FRAGMENTS_VERSION}`
    : `${PROMPT_VERSION}+${lane}.${LANE_PROMPT_VERSIONS[lane]}+${FRAGMENTS_VERSION}`;
}
