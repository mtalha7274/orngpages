import { readManifest } from '../../code/tools/site-edits';
import { usesTailwind } from '../../code/build/tailwind';

/**
 * PRODUCT-REVIEW §2.5: the check after design work tests the pages a turn changed like a visitor would (a browser
 * on desktop and on a phone, the menu, links, the contact form, accessibility), then a separate reviewer with a fixed
 * rubric lists what looks wrong, and the builder fixes the list once. It used to screenshot only the home page and
 * let the model that built the page judge its own work (OPEN-ISSUES O9).
 *
 * BUILDER-ENHANCEMENTS EN6: a richer review. More pages on a first build, more and sharper defects (the section, its
 * file, a severity and a fix in classes or tokens), and a fix pass that may rebuild a section when a defect is high.
 * EN17: the same call also describes each page's layout as it looks, so the builder (which can't see images) fixes
 * things right the first time.
 */

/** The rubric's version, logged with every check, so a change to it can be measured (`ai:eval`). */
export const REVIEW_RUBRIC_VERSION = 'site-review.v4';

/** Pages checked per turn: each costs two screenshots in the reviewer's call. A first build shows more of the site. */
export const MAX_CHECKED_PAGES = 3;
export const MAX_CHECKED_PAGES_FIRST_BUILD = 5;
/** Defects the reviewer may return, most serious first. */
export const MAX_REVIEW_DEFECTS = 10;
/** Problems handed to the builder's one fix pass: the browser's and the reviewer's together. */
export const MAX_DEFECTS = 12;
/** EN17: one page's layout description, at most (about 100 words). */
export const MAX_LAYOUT_CHARS = 600;

/** Files every page shows: a change to one of them is a change to all of them. */
const SITE_WIDE = /^(?:src\/Layout\.tsx|src\/styles\.css|theme\.json|site\.json)$/;

/**
 * The page paths a turn's changed files show up on, home first: a page's own file, the pages that import a changed
 * section, and for a site-wide file (layout, styles, theme) every page in menu order.
 */
export function pagesChanged(
  files: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): string[] {
  let pages: { path: string; file: string }[];
  try {
    pages = readManifest(files).pages;
  } catch {
    return ['/'];
  }
  const touched = new Set<string>();
  const siteWide = [...changed].some((path) => SITE_WIDE.test(path));
  for (const page of pages) {
    const source = files.get(page.file) ?? '';
    if (
      siteWide ||
      changed.has(page.file) ||
      [...changed].some((path) => {
        const name = /^src\/(?:sections|components)\/([^/]+)\.tsx$/.exec(path)?.[1];
        return (
          name !== undefined && new RegExp(`/(?:sections|components)/${name}['"]`).test(source)
        );
      })
    ) {
      touched.add(page.path);
    }
  }
  if (touched.size === 0) {
    return ['/'];
  }
  return [...touched].toSorted((a, b) => (a === '/' ? -1 : b === '/' ? 1 : 0));
}

/** EN6: which changed pages are opened first: home, then the shop or menu, then the rest in menu order, with the
 * legal pages and the kit's cart and checkout last (the store journey already tries those). */
const MAIN_PAGE_RE = /^\/(?:shop|store|products|menu)$/;
const LATE_PAGE_RE =
  /^\/(?:privacy|privacy-policy|terms|terms-of-service|cookies|legal|refunds?|returns|shipping|cart|checkout|order)$/;

function pageRank(path: string): number {
  if (path === '/') return 0;
  if (MAIN_PAGE_RE.test(path)) return 1;
  return LATE_PAGE_RE.test(path) ? 3 : 2;
}

/** The pages the check opens: the changed ones by priority, at most `MAX_CHECKED_PAGES` (five on a first build).
 * BQ11.1 says when there were more. */
export function pagesToCheck(
  files: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
  { firstBuild = false }: { firstBuild?: boolean } = {},
): string[] {
  return pagesChanged(files, changed)
    .map((path, index) => ({ path, index }))
    .toSorted((a, b) => pageRank(a.path) - pageRank(b.path) || a.index - b.index)
    .map(({ path }) => path)
    .slice(0, firstBuild ? MAX_CHECKED_PAGES_FIRST_BUILD : MAX_CHECKED_PAGES);
}

/**
 * EN6: what the reviewer is told about a page besides its screenshots: its file and its sections top to bottom, each
 * with its file, so a defect can name the component the builder has to change. Empty when site.json can't be read.
 */
export function pageOutline(files: ReadonlyMap<string, string>, path: string): string {
  let file: string | undefined;
  try {
    file = readManifest(files).pages.find((page) => page.path === path)?.file;
  } catch {
    return '';
  }
  const source = file ? files.get(file) : undefined;
  if (!file || source === undefined) {
    return '';
  }
  const sections = [
    ...source.matchAll(
      /import\s+(\w+)\s+from\s+['"][./]*(?:src\/)?((?:sections|components)\/[\w-]+)['"]/g,
    ),
  ]
    .map(([, name, rel]) => ({
      name: name!,
      file: `src/${rel}.tsx`,
      at: source.search(new RegExp(`<${name}\\b`)),
    }))
    .filter((section) => section.at >= 0)
    .toSorted((a, b) => a.at - b.at)
    .map((section) => `${section.name} (${section.file})`);
  return sections.length > 0
    ? `File ${file}. Sections, top to bottom: ${sections.join(', ')}.`
    : `File ${file}.`;
}

/** EN6: how the site is styled, so the reviewer's fixes are in classes and tokens the builder can use as written. */
export function stylingNote(files: ReadonlyMap<string, string>): string {
  return usesTailwind(files)
    ? 'The site is React with Tailwind CSS v4 classes and shadcn theme tokens (bg-background, text-foreground, bg-primary, text-primary-foreground, bg-muted, text-muted-foreground, bg-card, border-border, rounded-lg from the theme radius). Write fixes as those classes.'
    : 'The site is React with plain CSS classes in src/styles.css. Write fixes as CSS changes on the element or its class.';
}

const ANSWER = `First describe each page as it looks now, for that developer: its sections top to bottom, what each holds (heading, text, photos, cards and how many columns, buttons) and what looks off, in at most 80 words a page.

Each defect names:
- page: the page path
- section: the section it is in, by its name from the page's outline when you can tell (for example "Hero"), else where on the page
- file: that section's file from the outline, when you can tell
- severity: "high" when it looks broken or unusable (overlapping, cut off, wider than the phone, unreadable text, an empty photo spot, a section that falls apart on the phone), "medium" when it looks amateur (an uneven grid, weak hierarchy, styles that change between sections, cramped or empty spacing), "low" for polish
- problem: what is wrong, in one sentence
- fix: the exact change, in terms a developer who can't see the screenshot can make: the element, and the classes, tokens or values to change (for example "on the product grid, replace grid-cols-4 with grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 and add gap-6"). When a whole section needs rebuilding, say how it should be laid out instead.

Put the most serious problems first, at most ${MAX_REVIEW_DEFECTS}. Answer with JSON only, no other text:
{"layouts":[{"page":"/","layout":"Header: logo left, 4 links right. Hero: headline and button left, photo right, photo cut off on the phone. …"}],"defects":[{"page":"/","section":"Hero","file":"src/sections/Hero.tsx","severity":"high","problem":"…","fix":"…"}]}
When the pages look right, "defects" is [].`;

/** What the reviewer is told: a design lead's rubric, defects only, as JSON. It never edits. BUILDER-QUALITY-PLAN
 * BQ6.2 (v2): polish is in scope (alignment, rhythm, hierarchy, consistency) and so is unfinished content (empty
 * photo spots, placeholder copy), which v1 told it to ignore. Taste stays out. EN6 (v3): each page comes with its outline
 * (sections and their files) and how the site is styled, and each defect carries a section, a file, a severity and a
 * fix in classes or tokens, up to ten, most serious first. EN17 (v4): it first describes each page's layout as it looks. */
export const REVIEW_RUBRIC = `You review pages of a small business website as the design lead of a studio would before the client sees them. For each page you get its outline (its sections, top to bottom, and their files), a desktop screenshot, a phone screenshot (390 px wide) and what an automatic browser check found. You are also told how the site is styled. A developer who can't see the screenshots makes your fixes, so be exact.

Look at the whole of each page, top to bottom, and list the defects that make it look broken, unfinished or amateur:
- readability: low contrast, text over a busy photo, lines far too long, body text under 16 px on the phone
- layout: anything overlapping, cut off or wider than the phone screen; a menu squashed on the phone
- grid and rhythm: one card stretched across the page, cards of mismatched heights or styles in one row, uneven gaps between sections, cramped spots next to huge empty ones, things that don't line up on a common edge
- hierarchy: a hero headline that doesn't dominate, headings that compete, too many sizes or weights, a main call to action that doesn't stand out
- consistency: buttons, corners, shadows, icon sizes or colours that change between sections for no reason; a section that looks unstyled (browser defaults)
- unfinished content: an empty photo spot or grey box where a photo belongs, placeholder text ("Add your…", lorem ipsum, "Untitled", "your area"), sample reviews or phone numbers

Never list matters of taste the business could choose either way (a colour, a font, a style), and never ask for new sections or features.

${ANSWER}`;

/** BQ6.2: the same for app screens, judged as a product UI rather than a marketing page. */
/** BQ6.1: who app screens are seen as (`AppScreensService`); the rubric tells the reviewer it's expected. */
export const REVIEW_MEMBER_EMAIL = 'jordan.reyes@example.com';

export const APP_REVIEW_RUBRIC = `You review screens of a web app as a senior product designer would before release. For each screen you get its outline (its parts and their files, when known), a desktop screenshot, a phone screenshot (390 px wide) and what an automatic browser check found. You are also told how the app is styled. A developer who can't see the screenshots makes your fixes, so be exact. The screens are seen signed in as a test member, ${REVIEW_MEMBER_EMAIL}: their email where the account is shown is expected. A screen only the owner or staff may open shows a no-access message to this member; that is not a defect.

List the defects a user would notice:
- layout and density: content off a common grid, padding that changes between similar parts, wasted space or cramped lists on the phone, anything cut off or wider than the phone screen
- hierarchy: no clear main action on the screen, headings that don't separate its areas
- controls: buttons that look like plain text, several button styles for the same job, tap targets smaller than 44 px on the phone, inputs without labels
- states: a list with nothing in it and no empty state, raw ids or JSON shown to the user, a missing loading or error state
- consistency: cards, corners, spacing and icon sizes that differ between screens
- marketing on a working screen: hero banners, testimonials or long intros where the screen should just do its job
- unfinished content: placeholder text, empty image boxes, made-up personal data

Never list matters of taste, and never ask for new features.

${ANSWER}`;

export type DefectSeverity = 'high' | 'medium' | 'low';

/** EN6: one problem for the builder's fix pass, as a line it reads, and how serious it is. */
export interface Defect {
  severity: DefectSeverity;
  line: string;
}

const SEVERITY_ORDER: Readonly<Record<DefectSeverity, number>> = { high: 0, medium: 1, low: 2 };

function severityOf(value: unknown): DefectSeverity {
  return value === 'high' || value === 'low' ? value : 'medium';
}

/** Most serious first; the browser's own findings (listed first) stay ahead of the reviewer's at the same severity. */
export function bySeverity(defects: readonly Defect[]): Defect[] {
  return defects.toSorted((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const items = (list: unknown[]) =>
  list.map((item) => (item && typeof item === 'object' ? item : {}) as Record<string, unknown>);

/** What the reviewer's one call gives the finish pass: the defects, and each page's layout as it looks (EN17). */
export interface Review {
  defects: Defect[];
  /** One line per page, `/path: description`, each capped at `MAX_LAYOUT_CHARS`. */
  layouts: string[];
}

/** The reviewer's answer for the builder, read leniently, defects most serious first. An unreadable answer is null
 * (BQ11.1: no review), not "no defects", so the check never says the pages look right on the strength of it. */
export function parseReview(text: string): Review | null {
  try {
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    const parsed = json ? (JSON.parse(json) as { defects?: unknown; layouts?: unknown }) : null;
    if (!parsed || !Array.isArray(parsed.defects)) {
      return null;
    }
    const defects = bySeverity(
      items(parsed.defects)
        .filter((item) => str(item.problem).length > 0)
        .slice(0, MAX_REVIEW_DEFECTS)
        .map((item) => {
          const severity = severityOf(item.severity);
          const page = str(item.page);
          // `where` was the v2 rubric's field: still read, so an older answer isn't lost.
          const section = str(item.section) || str(item.where);
          const file = str(item.file);
          const place = [section, file && file !== section ? `(${file})` : '']
            .filter(Boolean)
            .join(' ');
          const fix = str(item.fix) ? ` Fix: ${str(item.fix)}` : '';
          return {
            severity,
            line: `[${severity}] ${page ? `On ${page}` : 'On the site'}${place ? `, ${place}` : ''}: ${str(item.problem)}${fix}`,
          };
        }),
    );
    const layouts = Array.isArray(parsed.layouts)
      ? items(parsed.layouts)
          .filter((item) => str(item.layout).length > 0)
          .slice(0, MAX_CHECKED_PAGES_FIRST_BUILD)
          .map((item) => {
            const layout = str(item.layout).replace(/\s+/g, ' ');
            const cut =
              layout.length > MAX_LAYOUT_CHARS
                ? `${layout.slice(0, MAX_LAYOUT_CHARS - 1)}…`
                : layout;
            return `${str(item.page) || 'A page'}: ${cut}`;
          })
      : [];
    return { defects, layouts };
  } catch {
    return null;
  }
}

/** EN13: room for the named files' current text in the fix request (about 10k tokens). */
export const FIX_FILES_MAX_CHARS = 40_000;

const NAMED_FILE = /\b(?:src|app)\/[\w./-]+\.(?:tsx|ts|css|json)\b/g;
const ON_PAGE = /\bOn (\/[^\s:,]*)/;

/**
 * BUILDER-ENHANCEMENTS EN13: the fix pass continues the run's conversation (its prefix is cached) instead of starting a
 * fresh one, so the files it saw there may be older than the files now. The files the problems name (a defect's file,
 * or the page a browser finding is on) come with the request as they are now, so each edit copies the current text.
 * Empty when none is named or found.
 */
export function fixFiles(
  files: ReadonlyMap<string, string>,
  problems: readonly Defect[],
  maxChars = FIX_FILES_MAX_CHARS,
): string {
  let pages: { path: string; file: string }[] = [];
  try {
    pages = readManifest(files).pages;
  } catch {
    // No readable site.json: only the files named outright.
  }
  const named = new Set<string>();
  for (const { line } of problems.slice(0, MAX_DEFECTS)) {
    for (const path of line.match(NAMED_FILE) ?? []) {
      named.add(path);
    }
    const page = ON_PAGE.exec(line)?.[1];
    const file = page ? pages.find((entry) => entry.path === page)?.file : undefined;
    if (file) {
      named.add(file);
    }
  }
  let used = 0;
  const shown: string[] = [];
  for (const path of named) {
    const content = files.get(path);
    if (content === undefined || used + content.length > maxChars) {
      continue;
    }
    shown.push(`--- ${path}\n${content.trimEnd()}`);
    used += content.length;
  }
  return shown.length > 0
    ? `The files these problems name, as they are now (copy each edit's text from here):\n${shown.join('\n')}`
    : '';
}

/** EN6: the site check's part of the run's one finish pass (EN15): small edits on the current files; a high-severity
 * defect may have its section file rewritten (`bigger`). The files the problems name come with the finish request, and
 * the reviewer's description of each page above the problems (EN17). */
export function fixRequest(
  problems: readonly Defect[],
  { bigger = false, layouts = [] }: { bigger?: boolean; layouts?: readonly string[] } = {},
): string {
  const how = bigger
    ? "Fix the high ones first. For a high one that small edits can't fix, rewrite that section's file with write_files (at most two files), keeping its content, its export and the photos it uses; fix the rest with edit_files, without rewriting whole files."
    : 'Fix them with edit_files, without rewriting whole files.';
  return `A browser opened the pages on desktop and on a 390 px phone, tried the menu, the links and the forms, and a design reviewer looked at them. Each problem has a severity and, where the reviewer could tell, its section's file and the exact fix. ${how} For an empty photo spot use a photo the site already has.${
    layouts.length > 0
      ? `\nHow the pages look now, from the screenshots:\n${layouts.map((layout) => `- ${layout}`).join('\n')}\nThe problems:`
      : ''
  }\n${problems
    .slice(0, MAX_DEFECTS)
    .map((problem) => `- ${problem.line}`)
    .join('\n')}`;
}
