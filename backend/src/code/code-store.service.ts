import { createHash } from 'node:crypto';
import {
  caseClash,
  type CodeDiagnostic,
  isLockedPath,
  type CodeVersionSource,
  type RedoManyResponse,
  type RevertManyResponse,
  isManagedPath,
  LAYOUT_PATH,
  googleFamiliesIn,
  PRODUCT_NAME,
  retiredFontsIn,
  type Section,
  sectionIdForFile,
  SITE_MANIFEST_PATH,
  THEME_PATH,
} from '@repo/shared';
import { CodeSavedHooks } from './code-saved-hooks';
import {
  APP_DATA_PATH,
  APP_SCHEMA_PATH,
  type AppDefinition,
  homeTextFromLinked,
  IMAGE_HOSTS,
  BUILT_IN_BACKEND,
  impliedCapabilities,
  usesBuiltInBackend,
  isProductFirst,
  pathRefusal,
} from '@repo/shared/app';
import {
  BACKEND_CONFIG_PATH,
  BACKEND_UNDO_NOTE,
  type BackendMode,
  backendModeOf,
  isBackendPlatformPath,
} from '@repo/shared/backend';
import { storeGuardRefusal } from '../apps/store/store-contract';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, IsNull, type Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { AssetsService } from '../assets/assets.service';
import { pageRenames, type Redirect } from '../seo/redirects/redirect-rules';
import { SiteRedirectsService } from '../seo/redirects/site-redirects.service';
import {
  AssetEntity,
  CodeVersionEntity,
  type CodeVersionFileChange,
  PageSectionEntity,
  ProjectEntity,
  ProjectFileEntity,
} from '../database/entities';
import { withTx } from '../database/with-tx';
import { BUILT_IN_BACKEND_OFF, BuiltInBackendPolicy } from '../platform/built-in-backend.policy';
import { AppConfigService } from '../config/app-config.service';
import { EventBus } from '../events/event-bus.service';
import { lockProject } from '../database/lock-project';
import type { PrerenderApp } from './build/prerender';
import { type SiteBuild, SiteBuildService } from './build/site-build.service';
import { formatCode } from './convert/format';
import { buildFixHints } from './build-hints';
import { kitUsageHints } from './kit-reference';
import { autofix } from './autofix';
import { fixJsonFiles } from './json-fixes';
import { applySampleSchema } from './sample-schema';
import { checkSyntax } from './syntax-check';
import { type HeldFile, runSaveGate } from './save-gate';
import {
  type DataHome,
  dataChangedFromHome,
  linkedSaveRefusal,
  loadDataHome,
  refreshLinkedFiles,
} from './data-link-sync';
import type { SchemaFix } from './schema-follow';
import {
  agentDroppedLockedFile,
  agentLockViolation,
  droppedLockedMessage,
  isAgentEdit,
  lockedMessage,
  locksAfterOwnerEdit,
  resolveLocks,
} from './code-locks';
import { renameWithImports } from './imports';
import { README_PATH, readmeTemplate, syncScaffold } from './scaffold';
import {
  type CodeFiles,
  type SectionsSnapshot,
  sectionsToCode,
  skippedSections,
} from './convert/sections-to-code';

export type FileEdit =
  | { kind: 'write'; path: string; content: string }
  /** Exact string replacement, like Claude Code's Edit: `old` must match exactly once unless `replaceAll`. */
  | { kind: 'replace'; path: string; old: string; new: string; replaceAll?: boolean }
  | { kind: 'delete'; path: string }
  | { kind: 'rename'; from: string; to: string };

export interface EditMeta {
  source: CodeVersionSource;
  summary: string;
  reason?: string;
  runId?: string;
  toolCallId?: string;
  userId?: string;
  /** Owner edits: the head the editor started from. A different head means someone else edited meanwhile. */
  baseVersionId?: string | null;
  /** The AI may only take away the site's last `<LeadForm>` through a delete the owner approved. */
  allowLeadFormRemoval?: boolean;
  /** Runs in the edit's transaction once the build passed, just before the files are saved, with the project row
   * locked. Throwing rolls the whole edit back (a change with a fixed price charges it here, so both happen or
   * neither). */
  beforePersist?: (manager: EntityManager, project: ProjectEntity) => Promise<void>;
  /** BUILD-REVIEW J2: a model's write tool. Fields a page uses are renamed or added to the schema, and the files that
   * build are saved when others don't (those come back as `held` and `draft`). */
  saveWhatBuilds?: boolean;
  /** MCP-SERVER-PLAN 4.5: each file's SHA-256 as the outside app last read it (null: must not exist yet). A file that
   * changed since is a `CONFLICT`. */
  expect?: Readonly<Record<string, string | null>>;
  /** MCP-SERVER-PLAN 4.5: the outside app (source `EXTERNAL`) whose change this is, shown in history. */
  external?: { clientName: string };
}

export interface EditSuccess {
  ok: true;
  versionId: string;
  contentVersion: number;
  summary: string;
  paths: string[];
  affectedSectionIds: string[];
  themeChanged: boolean;
  /** ANALYTICS-SEO-PLAN AS1.7.6: pages this change moved; their old addresses redirect once published. */
  redirects?: Redirect[];
  /** BUILD-REVIEW J1/J2: what the autofix changed that the model should hear (json-fixes.ts notes). */
  fixNotes?: string[];
  /** BUILD-REVIEW J2 (`saveWhatBuilds`): fields renamed in pages or added to the schema in this save. */
  schemaFixes?: SchemaFix[];
  /** J2: files of the write that weren't saved, with what stopped each. */
  held?: HeldFile[];
  /** J2: the held files as the write meant them, the run's next draft. */
  draft?: { path: string; content: string }[];
  /** J2: type mismatches left in the saved files (the site runs; the finish pass fixes them). */
  warnings?: CodeDiagnostic[];
}

export interface EditFailure {
  ok: false;
  code: 'EDIT_FAILED' | 'BUILD_FAILED' | 'CONFLICT' | 'NOTHING_CHANGED';
  message: string;
  hint?: string;
  diagnostics: CodeDiagnostic[];
}

export type EditResult = EditSuccess | EditFailure;

/** MCP-SERVER-PLAN 4.5: a file's version as outside apps see it (`read_file`'s `sha`). */
export function contentSha(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export class EditError extends Error {
  constructor(
    readonly code: EditFailure['code'],
    message: string,
    readonly hint?: string,
    readonly diagnostics: CodeDiagnostic[] = [],
  ) {
    super(message);
  }
}

/** CODE-EXPORT-PLAN CE1.13.3: the agent touched a file the owner locked. */
function lockedError(path: string): EditError {
  return new EditError('EDIT_FAILED', ...lockedMessage(path));
}

/** One edit applied to an in-memory file tree (exported for tests). */
export function applyEdit(files: Map<string, string>, edit: FileEdit): void {
  switch (edit.kind) {
    case 'write':
      files.set(edit.path, edit.content);
      return;
    case 'delete':
      if (!files.delete(edit.path)) {
        throw new EditError('EDIT_FAILED', `${edit.path} doesn't exist.`);
      }
      return;
    case 'rename': {
      const content = files.get(edit.from);
      if (content === undefined) {
        throw new EditError('EDIT_FAILED', `${edit.from} doesn't exist.`);
      }
      if (files.has(edit.to)) {
        throw new EditError('EDIT_FAILED', `${edit.to} already exists.`);
      }
      // D2.2: imports of the file (and the file's own relative imports) follow it.
      renameWithImports(files, edit.from, edit.to);
      return;
    }
    case 'replace': {
      const content = files.get(edit.path);
      if (content === undefined) {
        throw new EditError(
          'EDIT_FAILED',
          `${edit.path} doesn't exist.`,
          'Call list_files to see the real file names.',
        );
      }
      if (edit.old === edit.new) {
        // PRODUCT-REVIEW §2.4: 7 of 60 failed edits in development were this, often retried as is.
        throw new EditError(
          'EDIT_FAILED',
          'oldText and newText are the same, so nothing would change.',
          content.includes(edit.new)
            ? 'That text is already in the file exactly as you wrote it: the change may already be there. Read the file before editing again, and put the new wording in newText.'
            : 'Put the text as it is now in oldText and the new wording in newText.',
        );
      }
      // AGENT-QUALITY-PLAN AQ1.3: JSON escapes copied along with the code are undone in both texts alike.
      const escaped = jsonEscapesIn(edit.old, content);
      files.set(
        edit.path,
        replaceText(
          content,
          edit.path,
          stripLineNumbers(escaped ? unescapeJson(edit.old) : edit.old),
          stripLineNumbers(escaped ? unescapeJson(edit.new) : edit.new),
          edit.replaceAll,
        ),
      );
    }
  }
}

/** Files the site can't build without; owners and the AI can edit them but not delete, rename or move them. */
const UNREMOVABLE = new Set([SITE_MANIFEST_PATH, THEME_PATH, LAYOUT_PATH]);

/** D1.4: the managed scaffold is the server's; owners and the AI can't change it, only what it's built from. */
/** K2: what a model's write to `app/data.json` is told. */
export const SAMPLE_MODE_REFUSAL = {
  message: `${APP_DATA_PATH} is set by the platform.`,
  hint: `Leave ${APP_DATA_PATH} out: it says whether the app runs on sample data, and only the platform changes it. Write the screens and app/seed.json.`,
};

/**
 * K2: an edit that would switch the app between sample and real data (`app/data.json`), from a model: our builder
 * (`AI`) or an outside AI tool (`EXTERNAL`, MCP-SERVER-PLAN MC11.11). The owner's own saves and the platform's may.
 */
export function touchesDataMode(
  meta: Pick<EditMeta, 'source'>,
  edits: readonly FileEdit[],
): boolean {
  return (
    (meta.source === 'AI' || meta.source === 'EXTERNAL') &&
    edits.some((edit) => editTouches(edit, APP_DATA_PATH))
  );
}

function editTouches(edit: FileEdit, path: string): boolean {
  return edit.kind === 'rename' ? edit.from === path || edit.to === path : edit.path === path;
}

export function checkEditAllowed(
  edit: FileEdit,
  byOwner = false,
  backend: BackendMode = 'built-in',
): void {
  const touched = edit.kind === 'rename' ? [edit.from, edit.to] : [edit.path];
  const managed = touched.find(isManagedPath);
  if (managed) {
    throw new EditError(
      'EDIT_FAILED',
      `${managed} is managed by ${PRODUCT_NAME} and read-only.`,
      managed === 'src/App.tsx'
        ? 'It is generated from site.json: change the pages there (add_page, remove_page, update_page_settings).'
        : 'It describes how the project runs locally; the site is built without it.',
    );
  }
  // DYNAMIC-SITES-PLAN DY1.8: no backend of its own (API routes, server code, env files, SQL); the message says what to
  // use instead. Deleting such a file is always fine.
  const written = edit.kind === 'rename' ? edit.to : edit.kind === 'delete' ? null : edit.path;
  const refusal = written ? pathRefusal(written, backend) : null;
  if (refusal) {
    // CE1.17: owners see only the message, so it carries the reason.
    throw new EditError(
      'EDIT_FAILED',
      byOwner
        ? `${written} can't be created here: ${refusal}.`
        : `${written} can't be created here.`,
      `${refusal}.`,
    );
  }
  const removed = edit.kind === 'rename' ? edit.from : edit.kind === 'delete' ? edit.path : null;
  // EXTERNAL-BACKEND-PLAN EB3.1: the marker, the client and the changes that ran are the platform's to take away too.
  if (removed && backend === 'supabase' && isBackendPlatformPath(removed)) {
    throw new EditError(
      'EDIT_FAILED',
      `${removed} belongs to this project's Supabase and can't be ${edit.kind === 'rename' ? 'renamed or moved' : 'deleted'}.`,
      'It is written by the platform and follows the database.',
    );
  }
  if (removed && UNREMOVABLE.has(removed)) {
    throw new EditError(
      'EDIT_FAILED',
      `${removed} can't be ${edit.kind === 'rename' ? 'renamed or moved' : 'deleted'}: the site needs it.`,
    );
  }
}

const userData = (files: ReadonlyMap<string, string>): string[] => {
  try {
    const schema = JSON.parse(files.get(APP_SCHEMA_PATH) ?? '{}') as {
      collections?: Record<string, { kind?: string }>;
    };
    return Object.entries(schema.collections ?? {})
      .filter(([, collection]) => collection?.kind === 'user-data')
      .map(([name]) => name);
  } catch {
    return []; // The build reports malformed JSON.
  }
};

/** EB3.1: built-in sign-in, actions or visitor data added to a project whose backend is the owner's Supabase. */
export function builtInAppRefusal(
  current: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
): { message: string; hint: string } | null {
  const hint =
    "Sign-in, visitors' data and server work are in this project's own Supabase: use the client in src/lib/supabase.ts. app/schema.json stays for lists only the owner edits and for leads.";
  const added = ['app/auth.json', 'app/actions.json'].find(
    (path) => next.has(path) && !current.has(path),
  );
  if (added) {
    return { message: `${added} is for projects on the built-in backend.`, hint };
  }
  const before = new Set(userData(current));
  const collection = userData(next).find((name) => !before.has(name));
  return collection
    ? { message: `"${collection}" can't keep visitors' data in app/schema.json here.`, hint }
    : null;
}

/** A new project's files: the site plus the managed scaffold and a starting README. */
function withScaffold(files: CodeFiles): CodeFiles {
  const next = new Map(Object.entries(files));
  syncScaffold(next);
  if (!next.has(README_PATH)) {
    next.set(README_PATH, readmeTemplate(next));
  }
  return Object.fromEntries(next);
}

/** Models sometimes paste read_file's `  12| ` prefixes along with the code. */
function stripLineNumbers(text: string): string {
  const lines = text.split('\n');
  const prefixed = /^\s*\d+\| ?/;
  return lines.every((line) => prefixed.test(line) || line.trim() === '')
    ? lines.map((line) => line.replace(prefixed, '')).join('\n')
    : text;
}

/**
 * Exact replacement first (like Claude Code's Edit). If the exact text isn't there, match line by line ignoring
 * indentation, which is the usual way a model's copy drifts; that must still match exactly one place. The file
 * is re-formatted afterwards, so indentation of the new text doesn't matter.
 */
function replaceText(
  content: string,
  path: string,
  oldText: string,
  newText: string,
  replaceAll = false,
): string {
  const count = content.split(oldText).length - 1;
  if (count > 1 && !replaceAll) {
    throw new EditError(
      'EDIT_FAILED',
      `The text to replace appears ${count} times in ${path}.`,
      'Include more surrounding lines so it matches exactly once, or set replaceAll.',
    );
  }
  if (count >= 1) {
    return replaceAll
      ? content.replaceAll(oldText, newText)
      : content.replace(oldText, () => newText);
  }
  const lines = content.split('\n');
  const wanted = oldText.split('\n').map((line) => line.trim());
  while (wanted.length > 0 && wanted[0] === '') {
    wanted.shift();
  }
  while (wanted.length > 0 && wanted.at(-1) === '') {
    wanted.pop();
  }
  const matches: number[] = [];
  if (wanted.length > 0) {
    for (let start = 0; start + wanted.length <= lines.length; start += 1) {
      if (wanted.every((line, offset) => lines[start + offset]!.trim() === line)) {
        matches.push(start);
      }
    }
  }
  if (matches.length === 1) {
    const start = matches[0]!;
    return [...lines.slice(0, start), newText, ...lines.slice(start + wanted.length)].join('\n');
  }
  if (matches.length > 1) {
    throw new EditError(
      'EDIT_FAILED',
      `The text to replace appears ${matches.length} times in ${path}.`,
      'Include more surrounding lines so it matches exactly once.',
    );
  }
  // AGENT-QUALITY-PLAN AQ1.3: then ignoring spacing and quote style (`id='hero'` for `id="hero"`, two spaces for
  // one, a line break moved), and last ignoring spaces altogether: the ways a model's copy drifts. Each still has to
  // match exactly one place, and the file is re-formatted afterwards.
  for (const squeeze of [false, true]) {
    const loose = looseMatches(content, oldText, squeeze);
    if (loose.length === 1) {
      const [start, end] = loose[0]!;
      return `${content.slice(0, start)}${newText}${content.slice(end)}`;
    }
    if (loose.length > 1) {
      throw new EditError(
        'EDIT_FAILED',
        `The text to replace appears ${loose.length} times in ${path}.`,
        'Include more surrounding lines so it matches exactly once.',
      );
    }
  }
  // Show the file as it is now, so the retry can copy real lines without another read_file.
  const shown = content.length > 16_000 ? `${content.slice(0, 16_000)}\n…` : content;
  const near = closestLine(content, oldText);
  throw new EditError(
    'EDIT_FAILED',
    `The text to replace wasn't found in ${path}.`,
    `Copy a few whole lines from the file below exactly, then retry (don't ask the owner).${
      near ? ` The closest line is ${near.line}: ${near.text.trim()}` : ''
    }${
      path.startsWith('src/pages/')
        ? " Pages only list their sections: a section's markup is in its own file under src/sections/."
        : ''
    }\nCurrent ${path}:\n${shown}`,
  );
}

/** AQ1.3: the text carries JSON escapes (`\"`, `\n`) the file itself doesn't have: copied from an escaped string. */
function jsonEscapesIn(text: string, content: string): boolean {
  return (
    (text.includes('\\"') && !content.includes('\\"')) ||
    (text.includes('\\n') && !content.includes('\\n'))
  );
}

function unescapeJson(text: string): string {
  return text.replaceAll('\\"', '"').replaceAll('\\n', '\n');
}

/** Quote marks a model's copy swaps for each other: straight, curly and backtick, single or double. */
const QUOTE_RE = /['"`\u2018\u2019\u201C\u201D]/;

/** AQ1.3: `text` for loose matching (whitespace runs as one space, or none when `squeeze`; any quote mark as `"`,
 * PRODUCT-REVIEW §2.4: curly ones too), with each kept character's index in the original. */
function looseView(text: string, squeeze: boolean): { text: string; at: number[] } {
  let out = '';
  const at: number[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (/\s/.test(char)) {
      let end = index + 1;
      while (end < text.length && /\s/.test(text[end]!)) {
        end += 1;
      }
      if (!squeeze) {
        out += ' ';
        at.push(index);
      }
      index = end;
      continue;
    }
    out += QUOTE_RE.test(char) ? '"' : char;
    at.push(index);
    index += 1;
  }
  return { text: out, at };
}

/** Where `oldText` sits in `content` with spacing and quote style ignored, as [start, end) spans of `content`. Too
 * short a text matches nothing, so a stray fragment can't land somewhere arbitrary. */
export function looseMatches(
  content: string,
  oldText: string,
  squeeze: boolean,
): [number, number][] {
  const needle = looseView(oldText.trim(), squeeze).text;
  if (needle.length < (squeeze ? 16 : 8)) {
    return [];
  }
  const haystack = looseView(content, squeeze);
  const found: [number, number][] = [];
  for (
    let from = haystack.text.indexOf(needle);
    from !== -1 && found.length < 5;
    from = haystack.text.indexOf(needle, from + 1)
  ) {
    found.push([haystack.at[from]!, haystack.at[from + needle.length - 1]! + 1]);
  }
  return found;
}

function wordsOf(line: string): Set<string> {
  return new Set(line.toLowerCase().match(/[a-z0-9-]{2,}/g) ?? []);
}

/** The file's line most like the first line of `oldText` (shared words), to point a failed edit at the right place. */
function closestLine(content: string, oldText: string): { line: number; text: string } | null {
  const first = oldText.split('\n').find((line) => line.trim().length > 0) ?? '';
  const wanted = wordsOf(first);
  if (wanted.size === 0) {
    return null;
  }
  const lines = content.split('\n');
  let best = { line: 0, score: 0 };
  for (const [index, text] of lines.entries()) {
    const have = wordsOf(text);
    const shared = [...wanted].filter((word) => have.has(word)).length;
    const score = shared / Math.max(wanted.size, have.size, 1);
    if (score > best.score) {
      best = { line: index + 1, score };
    }
  }
  return best.score >= 0.3 ? { line: best.line, text: lines[best.line - 1]!.slice(0, 200) } : null;
}

/** J1/J2: the autofix's notes on a refused write: the retry must not undo them. */
function fixedNote(notes: readonly string[]): string {
  return notes.length > 0
    ? `\nAlready fixed for you (keep it that way):\n${notes.map((line) => `- ${line}`).join('\n')}`
    : '';
}

/** Up to 20, so one attempt can fix them all (the build reports every check's problems together). */
const MAX_DIAGNOSTICS = 20;

function describeDiagnostics(diagnostics: CodeDiagnostic[]): string {
  const lines = diagnostics
    .slice(0, MAX_DIAGNOSTICS)
    .map(
      (d) =>
        `${d.file ?? 'site'}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}: ${d.message}`,
    );
  if (diagnostics.length > MAX_DIAGNOSTICS) {
    lines.push(`…and ${diagnostics.length - MAX_DIAGNOSTICS} more.`);
  }
  return lines.join('\n');
}

/** Section ids whose files a change touched (preview highlighting). */
function affectedSections(changes: CodeVersionFileChange[]): string[] {
  return [
    ...new Set(changes.map((change) => sectionIdForFile(change.path)).filter((id) => id !== null)),
  ];
}

/**
 * C2.2: the file store. Every change goes through `applyEdits`: lock the project → apply the edits in memory →
 * build and render every page → only then persist the files and one `code_versions` row. A failed build changes
 * nothing and returns diagnostics the caller (The AI or the code editor) can act on.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
@Injectable()
export class CodeStoreService {
  private readonly logger = new Logger(CodeStoreService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(ProjectFileEntity) private readonly files: Repository<ProjectFileEntity>,
    @InjectRepository(CodeVersionEntity) private readonly versions: Repository<CodeVersionEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly assets: AssetsService,
    private readonly builder: SiteBuildService,
    private readonly events: EventBus,
    private readonly config: AppConfigService,
    private readonly redirects: SiteRedirectsService,
    private readonly savedHooks: CodeSavedHooks,
    private readonly builtIn: BuiltInBackendPolicy,
  ) {}

  /** C4.3 (lazy half): a project without code is converted from its sections the first time it's needed. */
  async ensureCode(
    projectId: string,
    first: Pick<EditMeta, 'source' | 'summary'> = {
      source: 'MIGRATION',
      summary: 'Turned your project into code',
    },
  ): Promise<void> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, codeVersionId: true },
    });
    if (!project) {
      throw new NotFoundException();
    }
    if (project.codeVersionId) {
      return;
    }
    await withTx(this.dataSource, async (manager) => {
      const locked = await lockProject(manager, projectId);
      if (locked.codeVersionId) {
        return;
      }
      const files = withScaffold(await this.convertFromSections(manager, locked));
      const build = await this.builder.build(new Map(Object.entries(files)));
      if (!build.ok) {
        // A conversion bug must never leave a project uneditable; keep the code (The AI can fix it) but log loudly.
        this.logger.error(
          `code.convert.build_failed projectId=${projectId} ${describeDiagnostics(build.diagnostics)}`,
        );
      }
      await this.persist(manager, locked, files, [], first);
    });
  }

  private async convertSections(
    snapshot: SectionsSnapshot,
    projectId?: string,
  ): Promise<CodeFiles> {
    const files = await sectionsToCode(snapshot);
    for (const skipped of skippedSections.splice(0)) {
      this.logger.warn(
        `code.convert.section_skipped projectId=${projectId ?? '-'} sectionId=${skipped.id} type=${skipped.type} ${skipped.message}`,
      );
    }
    return files;
  }

  /** C4.3: section-era rows (read-only since C9) converted for a project that has no code yet. */
  private async convertFromSections(
    manager: EntityManager,
    project: ProjectEntity,
  ): Promise<CodeFiles> {
    const rows = await manager
      .getRepository(PageSectionEntity)
      .find({ where: { projectId: project.id }, order: { order: 'ASC' } });
    const sections = rows.map(
      (row) =>
        ({
          id: row.id,
          type: row.type,
          variant: row.variant,
          order: row.order,
          isVisible: row.isVisible,
          content: row.content,
        }) as Section,
    );
    const assets = await this.assets.resolveForPage(
      project.id,
      project.siteSettings,
      project.seo,
      rows,
    );
    return this.convertSections(
      {
        theme: project.theme,
        siteSettings: project.siteSettings,
        seo: project.seo,
        sections,
        assets,
      },
      project.id,
    );
  }

  async readFiles(projectId: string): Promise<Map<string, string>> {
    await this.ensureCode(projectId);
    const rows = await this.files.find({ where: { projectId }, order: { path: 'ASC' } });
    return new Map(rows.map((row) => [row.path, row.content]));
  }

  async head(projectId: string): Promise<{ versionId: string | null; contentVersion: number }> {
    const project = await this.projects.findOneOrFail({
      where: { id: projectId },
      select: { id: true, codeVersionId: true, contentVersion: true },
    });
    return { versionId: project.codeVersionId, contentVersion: project.contentVersion };
  }

  async buildCurrent(projectId: string, mode: 'static' | 'preview' = 'static'): Promise<SiteBuild> {
    const files = await this.readFiles(projectId);
    return this.builder.build(files, { mode, year: new Date().getUTCFullYear() });
  }

  /** The current build as visitors see it: pages rendered with the records `load` gives (screenshots, checks). */
  async buildAsSeen(
    projectId: string,
    load: (app: AppDefinition | null) => Promise<PrerenderApp | undefined>,
  ): Promise<SiteBuild> {
    const build = await this.buildCurrent(projectId, 'static');
    return this.builder.withData(build, build.ok ? await load(build.app) : undefined);
  }

  async applyEdits(
    projectId: string,
    ownerId: string,
    edits: FileEdit[],
    meta: EditMeta,
  ): Promise<EditResult> {
    if (meta.runId && meta.toolCallId) {
      const existing = await this.versions.findOne({
        where: { runId: meta.runId, toolCallId: meta.toolCallId },
      });
      if (existing) {
        return this.toSuccess(existing, false);
      }
    }
    await this.ensureCode(projectId);
    try {
      const result = await withTx(this.dataSource, async (manager) => {
        const project = await lockProject(manager, projectId);
        if (meta.baseVersionId !== undefined && meta.baseVersionId !== project.codeVersionId) {
          // C8.4: someone else (usually the AI) saved meanwhile. That's only a conflict if they touched a file
          // this edit changes; otherwise the edits apply on top of theirs (one writer at a time).
          const changed = await this.pathsChangedSince(
            manager,
            projectId,
            project.codeVersionId,
            meta.baseVersionId,
          );
          const clash = edits
            .flatMap((edit) => (edit.kind === 'rename' ? [edit.from, edit.to] : [edit.path]))
            .find((path) => !changed || changed.has(path));
          if (clash) {
            throw new EditError(
              'CONFLICT',
              `${clash} changed since you opened it.`,
              'Reload the latest code and make your change again.',
            );
          }
        }
        const current = await this.loadFiles(manager, projectId);
        if (meta.expect) {
          // MCP-SERVER-PLAN 4.5: one file changed since the outside app read it, the whole change is refused.
          const stale = Object.entries(meta.expect).find(([path, sha]) => {
            const content = current.get(path);
            return (content === undefined ? null : contentSha(content)) !== sha;
          });
          if (stale) {
            const [path] = stale;
            throw new EditError(
              'CONFLICT',
              current.has(path)
                ? `${path} changed since you read it.`
                : `${path} doesn't exist (it was removed, or never was).`,
              'Read the file again (read_file) and make your change on its current text.',
            );
          }
        }
        const next = new Map(current);
        // SHARED-DATA-PLAN SD2: a project using another's data starts from its home's current data setup.
        const home = await loadDataHome(manager, project);
        const refreshed = home ? refreshLinkedFiles(next, home) : [];
        if (home && refreshed.length > 0 && meta.source !== 'MIGRATION') {
          const stale = edits
            .flatMap((edit) => (edit.kind === 'rename' ? [edit.from, edit.to] : [edit.path]))
            .find((path) => (refreshed as string[]).includes(path));
          if (stale) {
            throw new EditError(
              'CONFLICT',
              `${stale} changed in ${home.name} (this project uses its data) since you read it.`,
              'Read the file again and make your change on its current text.',
            );
          }
        }
        // CLONE-IMPORT-PLAN IM4.2: an imported project is refused the same paths as the AI's and the owner's writes.
        // MCP-SERVER-PLAN 4.5: and an outside AI tool's (`EXTERNAL`), told the full reason like the owner.
        const guarded =
          meta.source === 'AI' ||
          meta.source === 'OWNER' ||
          meta.source === 'IMPORT' ||
          meta.source === 'EXTERNAL';
        // CODE-EXPORT-PLAN CE1.13.3: the agent never changes a locked file. "The agent" is any AI edit and anything
        // written during a run (the design pack writes as MIGRATION with a runId).
        const locks = project.codeLockedPaths ?? [];
        const byAgent = isAgentEdit(meta);
        const locked = agentLockViolation(meta, locks, edits);
        if (locked) {
          throw lockedError(locked);
        }
        // BUILDER-ENHANCEMENTS K2: whether the app runs on sample data is the platform's to change (K3), not the model's.
        if (touchesDataMode(meta, edits)) {
          throw new EditError('EDIT_FAILED', SAMPLE_MODE_REFUSAL.message, SAMPLE_MODE_REFUSAL.hint);
        }
        const backend = backendModeOf(current);
        // EB3.1: which Supabase a project uses is set only by connecting it, never by a template, an import or a model.
        if (
          meta.source !== 'MIGRATION' &&
          edits.some((edit) => editTouches(edit, BACKEND_CONFIG_PATH))
        ) {
          throw new EditError(
            'EDIT_FAILED',
            `${BACKEND_CONFIG_PATH} is set by the platform.`,
            'The owner connects or changes the Supabase project on the Supabase tab.',
          );
        }
        for (const edit of edits) {
          if (guarded) {
            checkEditAllowed(edit, meta.source === 'OWNER' || meta.source === 'EXTERNAL', backend);
          }
          applyEdit(next, edit);
        }
        // EB3.1: such a project has one place for accounts and visitors' data. Files from before the owner connected keep
        // building until they're replaced.
        if (guarded && backend === 'supabase') {
          const refusal = builtInAppRefusal(current, next);
          if (refusal) throw new EditError('EDIT_FAILED', refusal.message, refusal.hint);
        }
        if (!this.config.get('core').INTERACTIVE_APPS_ENABLED) {
          const appFiles = ['app/auth.json', 'app/actions.json', 'app/ai.json'];
          let manifest: { pages?: { render?: string }[] } = {};
          let schema: { collections?: Record<string, { kind?: string }> } = {};
          try {
            manifest = JSON.parse(next.get('site.json') ?? '{}') as typeof manifest;
            schema = JSON.parse(next.get('app/schema.json') ?? '{}') as typeof schema;
          } catch {
            /* Build diagnostics report malformed JSON. */
          }
          if (
            appFiles.some((path) => next.has(path) && next.get(path) !== current.get(path)) ||
            manifest.pages?.some((p) => p.render === 'app') ||
            Object.values(schema.collections ?? {}).some((c) => c.kind === 'user-data')
          )
            throw new EditError(
              'EDIT_FAILED',
              'Interactive apps are not enabled for this deployment.',
              'Explain the limitation and ask before substituting a website.',
            );
        }
        // App.tsx follows site.json's pages, and a folder's .gitkeep goes once it holds a real file.
        syncScaffold(next);
        const clash = caseClash(next.keys());
        if (clash) {
          throw new EditError(
            'EDIT_FAILED',
            `${clash[1]} and ${clash[0]} differ only in upper/lower case.`,
            'Pick a different name: many computers treat them as the same file.',
          );
        }
        let syntaxProblems: CodeDiagnostic[] = [];
        // J1/J2: what the autofix changed that the model should hear ("createdAt is built in"), saved or refused.
        const fixNotes: string[] = [];
        // BUILDER-ENHANCEMENTS K1: an app on sample data has the schema its seed and screens describe, worked out by
        // code (the model writes neither the schema nor its rules); the JSON fixes then add the default sign-in.
        const inferred = applySampleSchema(next, (path) => isLockedPath(path, locks), fixNotes);
        if (inferred.length > 0 && meta.source !== 'AI') {
          fixJsonFiles(next, inferred, (path) => isLockedPath(path, locks));
        }
        // AI-COST-PLAN Q3.4: the AI's usual slips (a made-up theme variable, a missing kit import, `class=`) are
        // fixed here instead of failing the build and costing another model call.
        if (meta.source === 'AI') {
          const touched = [
            ...edits.flatMap((edit) => (edit.kind === 'rename' ? [edit.to] : [edit.path])),
            ...inferred,
          ];
          // CE1.13.4: build fixes never change a locked file.
          const fixed = autofix(next, touched, (path) => isLockedPath(path, locks), fixNotes);
          if (fixed.length > 0) {
            this.logger.log(`code.autofix projectId=${projectId} files=${fixed.join(',')}`);
          }
          // BUILDER-ENHANCEMENTS EN5: each changed script parsed on its own (milliseconds). HTML habits are repaired
          // where the parse says, kept only when the file then parses; what still doesn't parse is refused below,
          // before the full build.
          const syntax = await checkSyntax(next, touched, {
            repair: true,
            isLocked: (path) => isLockedPath(path, locks),
          });
          syntaxProblems = syntax.diagnostics;
          for (const path of syntax.repaired) {
            // eslint-disable-next-line no-await-in-loop -- a handful of files per edit
            next.set(path, await formatCode(next.get(path)!, path));
          }
          if (syntax.repaired.length > 0) {
            this.logger.log(
              `code.syntax_repair projectId=${projectId} files=${syntax.repaired.join(',')}`,
            );
          }
        }
        // Keep files tidy after replacements (indentation of pasted text doesn't matter).
        for (const edit of edits) {
          if (edit.kind === 'replace' && next.has(edit.path)) {
            // eslint-disable-next-line no-await-in-loop -- a handful of files per edit
            next.set(edit.path, await formatCode(next.get(edit.path)!, edit.path));
          }
        }
        const changes = diff(current, next);
        if (changes.length === 0) {
          throw new EditError('NOTHING_CHANGED', 'That edit left the files exactly as they were.');
        }
        // EB8: saving code that uses our own database, sign-in or files turns them on (CB1), so a project that may not
        // have them can't save it. A template or an undo (`MIGRATION`) may.
        if (
          guarded &&
          !usesBuiltInBackend(project) &&
          impliedCapabilities(next).some((id) => BUILT_IN_BACKEND.has(id)) &&
          !(await this.builtIn.allows(project))
        ) {
          throw new EditError(
            'EDIT_FAILED',
            BUILT_IN_BACKEND_OFF.message,
            'Leave out app/schema.json collections, app/auth.json, app/actions.json and useUpload. With Supabase connected, use tables, sign-in and storage there through src/lib/supabase.ts.',
          );
        }
        // CE1.13.3: the final diff too, so a rename elsewhere can't rewrite a locked file's imports.
        const lockedChange = agentLockViolation(
          meta,
          locks,
          [],
          changes.map((change) => change.path),
        );
        if (lockedChange) {
          throw lockedError(lockedChange);
        }
        // CE1.13.8: nor take a locked file off the site (a new hero put on the page in place of the locked one).
        const dropped = agentDroppedLockedFile(meta, locks, current, next);
        if (dropped) {
          throw new EditError('EDIT_FAILED', ...droppedLockedMessage(dropped));
        }
        // PROTOTYPE-QUALITY-PLAN PQ1.2: the Lahore Bakery (2026-10-22) lost its cart button when the AI rewrote the
        // header for footer links. What buyers need stays while the store is on.
        if (meta.source === 'AI') {
          const refusal = storeGuardRefusal(current, next);
          if (refusal) {
            throw new EditError('EDIT_FAILED', refusal.message, refusal.hint);
          }
          // A retired font stays where it already was, but the AI can't newly pick one.
          const before = retiredFontsIn(current.get(THEME_PATH));
          const retired = retiredFontsIn(next.get(THEME_PATH)).filter(
            (font) => !before.includes(font),
          );
          if (retired.length > 0) {
            throw new EditError(
              'EDIT_FAILED',
              `${retired.join(', ')} isn't offered for new looks.`,
              'Pick another heading font, such as newsreader, playfair-display, lora or dm-serif-display.',
            );
          }
        }
        // CN5.2: a Google family outside the list is checked with Google by a clone or an import; the agent can keep
        // or drop one, not set a new one (an unknown family fails the whole font request). The owner's own edits
        // (Code view, GitHub) may, like any other theme.json change they make.
        if (meta.source === 'AI' && next.has(THEME_PATH)) {
          const before = googleFamiliesIn(current.get(THEME_PATH));
          const added = Object.entries(googleFamiliesIn(next.get(THEME_PATH)))
            .filter(([slot, family]) => before[slot as keyof typeof before] !== family)
            .map(([, family]) => family);
          if (added.length > 0) {
            throw new EditError(
              'EDIT_FAILED',
              `${added.join(', ')} can't be added to googleFonts here.`,
              'Pick the heading and body fonts from the listed ones (fonts.heading, fonts.body); googleFonts only keeps what a clone or import set.',
            );
          }
        }
        const badImages = await this.foreignImages(manager, projectId, changes);
        // YOUR-AI-PLAN YA2.4: a file attached to the owner's message is private and expires: it goes on the site only
        // once saved to the site's images.
        const messageFiles = badImages.filter((url) => url.includes(`/assets/${projectId}/_log/`));
        if (messageFiles.length > 0) {
          throw new EditError(
            'EDIT_FAILED',
            `These images are attached to the owner's messages, which are private and expire: ${messageFiles.join(', ')}`,
            'Save the image to the site first (save_attachment_to_site with its attachmentId), then use the address it answers.',
          );
        }
        if (badImages.length > 0) {
          // CE1.17: an owner pasting another site's image link gets owner wording.
          const byOwner = meta.source === 'OWNER';
          throw new EditError(
            'EDIT_FAILED',
            `These images don't belong to this site: ${badImages.join(', ')}`,
            byOwner
              ? 'Upload the image in Files, then use its link.'
              : "Use images uploaded to this site (from the owner's attachments or search_stock_photos), not another site's.",
            badImages.map((url) => ({
              file: null,
              line: null,
              column: null,
              message: byOwner
                ? `This image isn't from this site: ${url}. Upload the image in Files, then use its link.`
                : `Unknown image ${url}`,
            })),
          );
        }
        // BUILD-REVIEW J2: only what won't run refuses; a model's write follows the schema and saves what builds.
        const gate = await runSaveGate({
          builder: this.builder,
          current,
          next,
          syntaxProblems,
          forgiving: meta.source === 'AI' && meta.saveWhatBuilds === true,
          isLocked: (path) => isLockedPath(path, locks),
          // What published sites load images from (site-host/csp.ts): this site's uploads and Pexels.
          allowedImageHosts: [...IMAGE_HOSTS, this.assetsHost()],
        });
        if (!gate.ok && gate.stage === 'syntax') {
          // EN5: refused before the bundle, Tailwind, the type check and the render, every changed file's together.
          const described = describeDiagnostics(gate.diagnostics);
          const usage = [...kitUsageHints(described), ...buildFixHints(described, next)];
          throw new EditError(
            'BUILD_FAILED',
            `The change was not saved because these files don't parse:\n${described}`,
            `Fix the syntax and try the edit again. Nothing was changed. Only syntax was checked so far; the full build runs once every file parses.${usage.length > 0 ? `\nHow to use it:\n${usage.map((line) => `- ${line}`).join('\n')}` : ''}${fixedNote(fixNotes)}`,
            gate.diagnostics,
          );
        }
        if (!gate.ok) {
          const described = describeDiagnostics(gate.diagnostics);
          // FOLLOW-THROUGH-PLAN T4.2: a kit component used wrong gets its correct usage in the hint; BQ9: an app file,
          // a record type or a hook gets its right shape too.
          const usage = [...kitUsageHints(described), ...buildFixHints(described, next)];
          throw new EditError(
            'BUILD_FAILED',
            `The change was not saved because the site would break:\n${described}`,
            `Fix the problem and try the edit again. Nothing was changed.${usage.length > 0 ? `\nHow to use it:\n${usage.map((line) => `- ${line}`).join('\n')}` : ''}${fixedNote(fixNotes)}`,
            gate.diagnostics,
          );
        }
        const { build } = gate;
        const saving = gate.files;
        const savedChanges = gate.files === next ? changes : diff(current, saving);
        if (home) {
          await this.saveDataInHome(home, project, ownerId, saving, meta);
        }
        // EN16: only a business website must keep its form; a product (a store, an app, a tool) never had to have one.
        if (
          meta.source === 'AI' &&
          !meta.allowLeadFormRemoval &&
          !isProductFirst(project.intakeAnswers?.intent) &&
          build.formKeys.length === 0
        ) {
          const before = await this.builder.build(current);
          if (before.formKeys.length > 0) {
            throw new EditError(
              'EDIT_FAILED',
              "That change would remove the site's lead form (how customers reach the owner), so it wasn't saved.",
              'Keep the <LeadForm> in place. If the owner really wants it gone, ask them; removing the Contact section with delete_file asks them for you.',
            );
          }
        }
        await meta.beforePersist?.(manager, project);
        const saved = await this.persist(
          manager,
          project,
          Object.fromEntries(saving),
          savedChanges,
          meta,
          build,
        );
        // CE1.13.7: locks follow the owner's renames and go with deleted files, in the same transaction.
        if (!byAgent && locks.length > 0) {
          const nextLocks = locksAfterOwnerEdit(locks, edits, saving);
          if (nextLocks.join('\n') !== locks.join('\n')) {
            await manager
              .getRepository(ProjectEntity)
              .update(project.id, { codeLockedPaths: nextLocks });
          }
        }
        const notes: Pick<EditSuccess, 'fixNotes' | 'schemaFixes' | 'held' | 'draft' | 'warnings'> =
          {
            ...(fixNotes.length + gate.dropped.length > 0
              ? {
                  fixNotes: [
                    ...fixNotes,
                    ...gate.dropped.map(
                      (path) =>
                        `Left out ${path}: not a file name the site can save (files live under src/). Nothing to fix; don't send it again.`,
                    ),
                  ],
                }
              : {}),
            ...(gate.schemaFixes.length > 0 ? { schemaFixes: gate.schemaFixes } : {}),
            ...(gate.held.length > 0 ? { held: gate.held, draft: gate.draft } : {}),
            ...(gate.warnings.length > 0 ? { warnings: gate.warnings } : {}),
          };
        return { version: saved, notes };
      });
      const { version, notes } = result;
      await this.events.publishProject(
        { id: projectId, userId: ownerId },
        {
          type: 'page.updated',
          projectId,
          contentVersion: version.contentVersion,
          // The owner's own edits (Edit text, Select) aren't highlighted: the preview scrolled to the section and
          // flashed it after every word they changed (BUILDER-UI-PLAN BU6.8).
          ...(meta.source === 'OWNER'
            ? {}
            : { changeSetId: version.id, affectedSectionIds: version.affectedSectionIds }),
        },
      );
      await this.savedHooks.emit({
        projectId,
        ownerId,
        versionId: version.id,
        source: meta.source,
      });
      return {
        ...this.toSuccess(
          version,
          version.files.some((change) => change.path === THEME_PATH),
        ),
        ...notes,
      };
    } catch (error) {
      if (error instanceof EditError) {
        return {
          ok: false,
          code: error.code,
          message: error.message,
          hint: error.hint,
          diagnostics: error.diagnostics,
        };
      }
      throw error;
    }
  }

  /**
   * SHARED-DATA-PLAN SD2 (SD0.2): a linked project's save that changed the data setup is saved in its home first,
   * through the home's own build check and locks, and only if the home's files are still the ones this save started
   * from. Called with the linked project locked; the home never waits on a linked project inside its own save (it
   * copies to them after it commits), so the two can't deadlock.
   */
  private async saveDataInHome(
    home: DataHome,
    project: ProjectEntity,
    ownerId: string,
    files: ReadonlyMap<string, string>,
    meta: EditMeta,
  ): Promise<void> {
    const refusal = linkedSaveRefusal(files, home);
    if (refusal) {
      throw new EditError('EDIT_FAILED', refusal.message, refusal.hint);
    }
    const changed = dataChangedFromHome(files, home);
    if (changed.length === 0) {
      return;
    }
    const edits: FileEdit[] = changed.map((path) => {
      const content = files.get(path);
      return content === undefined
        ? { kind: 'delete', path }
        : {
            kind: 'write',
            path,
            content: homeTextFromLinked(path, content, home.files.get(path) ?? null),
          };
    });
    const expect = Object.fromEntries(
      changed.map((path) => {
        const text = home.files.get(path) ?? null;
        return [path, text === null ? null : contentSha(text)];
      }),
    );
    const result = await this.applyEdits(home.id, ownerId, edits, {
      source: meta.source,
      summary: `${meta.summary} (from ${project.name})`,
      ...(meta.userId ? { userId: meta.userId } : {}),
      ...(meta.external ? { external: meta.external } : {}),
      expect,
    });
    if (!result.ok && result.code !== 'NOTHING_CHANGED') {
      throw new EditError(
        result.code === 'CONFLICT' ? 'CONFLICT' : 'BUILD_FAILED',
        result.code === 'CONFLICT'
          ? `${home.name}'s data setup changed meanwhile (this project uses its data), so nothing was saved.`
          : `This change to the data setup would break ${home.name}, which this project's data belongs to: ${result.message}`,
        result.code === 'CONFLICT'
          ? 'Try the change again: it starts from the latest setup.'
          : `Change it so ${home.name}'s pages still work with it, or make the change in ${home.name} and update its pages there.${result.hint ? ` ${result.hint}` : ''}`,
        result.diagnostics,
      );
    }
  }

  /** Writes the new file tree (only the files that changed) and one version row. */
  private async persist(
    manager: EntityManager,
    project: ProjectEntity,
    files: CodeFiles,
    changes: CodeVersionFileChange[],
    meta: EditMeta,
    build?: SiteBuild,
  ): Promise<CodeVersionEntity> {
    const versionId = uuidv7();
    const isInitial = changes.length === 0;
    const recorded = isInitial
      ? Object.entries(files).map(([path, after]) => ({ path, before: null, after }))
      : changes;
    const contentVersion = project.contentVersion + 1;
    const version = await manager.getRepository(CodeVersionEntity).save(
      manager.getRepository(CodeVersionEntity).create({
        id: versionId,
        projectId: project.id,
        parentVersionId: project.codeVersionId,
        source: meta.source,
        runId: meta.runId ?? null,
        toolCallId: meta.toolCallId ?? null,
        userId: meta.userId ?? null,
        summary: meta.summary,
        reason: meta.reason ?? null,
        externalClient: meta.external?.clientName ?? null,
        files: recorded,
        affectedSectionIds: isInitial ? [] : affectedSections(recorded),
        contentVersion,
        revertsVersionId: null,
        revertedAt: null,
      }),
    );
    const fileRepo = manager.getRepository(ProjectFileEntity);
    const deleted = recorded.filter((change) => change.after === null).map((change) => change.path);
    if (deleted.length > 0) {
      await fileRepo.delete(deleted.map((path) => ({ projectId: project.id, path })));
    }
    const written = recorded.filter((change) => change.after !== null);
    if (written.length > 0) {
      await fileRepo.upsert(
        written.map((change) => ({
          projectId: project.id,
          path: change.path,
          content: change.after!,
          versionId,
        })),
        ['projectId', 'path'],
      );
    }
    const update: Partial<ProjectEntity> = { codeVersionId: versionId, contentVersion };
    // theme.json is the source of truth for colours and fonts; mirror it for the dashboard (thumbnails, brand).
    if (build?.theme && recorded.some((change) => change.path === THEME_PATH)) {
      update.theme = build.theme;
    }
    // site.json's name is what visitors see in the header; the dashboard and builder show the project's name, so
    // a rename by the AI or in the code reaches both (it used to change the site only).
    const name = build?.manifest?.name.trim().slice(0, 80);
    if (
      name &&
      name !== project.name &&
      recorded.some((change) => change.path === SITE_MANIFEST_PATH)
    ) {
      update.name = name;
    }
    await manager.getRepository(ProjectEntity).update(project.id, update);
    // ANALYTICS-SEO-PLAN AS1.7: a page whose address changed keeps its old address working (301 once published).
    const siteJson = recorded.find((change) => change.path === SITE_MANIFEST_PATH);
    if (siteJson?.after) {
      await this.redirects.onSiteJsonSaved(manager, project.id, siteJson.before, siteJson.after);
    }
    // CAPABILITIES-PLAN CB1: a save that uses a capability (app/schema.json, app/auth.json, useUpload) turns it on,
    // so the project panel always shows what the project uses. Never turns one off: that's the owner's call.
    const implied = impliedCapabilities(new Map(Object.entries(files)));
    if (implied.length > 0) {
      await manager.query(
        `UPDATE projects SET capabilities = ARRAY(SELECT DISTINCT unnest(capabilities || $2::text[])) WHERE id = $1`,
        [project.id, implied],
      );
    }
    return version;
  }

  /** CODE-EXPORT-PLAN CE1.13.1, CE1.13.6: replaces the owner's lock list. Adding a lock needs a plan (`canAdd`);
   * removing always works. Returns the stored list. */
  async setLocks(projectId: string, paths: readonly string[], canAdd: boolean): Promise<string[]> {
    await this.ensureCode(projectId);
    return withTx(this.dataSource, async (manager) => {
      const project = await lockProject(manager, projectId);
      const current = project.codeLockedPaths ?? [];
      const files = await this.loadFiles(manager, projectId);
      const next = resolveLocks(paths, files.keys(), current, canAdd);
      if (next.join('\n') !== current.toSorted().join('\n')) {
        await manager.getRepository(ProjectEntity).update(projectId, { codeLockedPaths: next });
      }
      return next;
    });
  }

  /** CE1.11: files the owner edited by hand since this chat's last finished run (none before its first run). MCP-SERVER-PLAN
   * MC0.9: and an outside AI tool's edits (`EXTERNAL`), told to the agent the same way. */
  async ownerEditedSince(projectId: string, sessionId: string): Promise<string[]> {
    const rows = (await this.dataSource.query(
      `SELECT DISTINCT change->>'path' AS path
         FROM "code_versions" cv, jsonb_array_elements(cv."files") AS change
        WHERE cv."projectId" = $1 AND cv."source" IN ('OWNER', 'EXTERNAL')
          AND cv."createdAt" > (SELECT max(r."finishedAt") FROM "agent_runs" r WHERE r."sessionId" = $2)
        ORDER BY 1
        LIMIT 41`,
      [projectId, sessionId],
    )) as { path: string }[];
    return rows.map((row) => row.path).filter((path) => !isManagedPath(path));
  }

  /** LAUNCH-FIXES-PLAN L2.1: the site's first build is done (an owner-written site, OPEN-ISSUES O30). */
  async markFirstBuildDone(projectId: string): Promise<void> {
    await this.projects.update(
      { id: projectId, firstBuildCompletedAt: IsNull() },
      { firstBuildCompletedAt: new Date() },
    );
  }

  /** B5.4.7: images from our asset storage in the changed files must be this project's own uploads. Other image
   * URLs (Pexels, the owner's own site, a CDN) are left alone. */
  private assetsHost(): string {
    try {
      return new URL(this.config.get('storage').ASSETS_PUBLIC_BASE_URL).hostname;
    } catch {
      return '';
    }
  }

  private async foreignImages(
    manager: EntityManager,
    projectId: string,
    changes: CodeVersionFileChange[],
  ): Promise<string[]> {
    const base = this.config.get('storage').ASSETS_PUBLIC_BASE_URL.replace(/\/+$/, '');
    const pattern = new RegExp(
      `${base.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}/assets/([^/"'\\s]+)/([^/"'\\s]+)/[^"'\\s)]*`,
      'g',
    );
    const refs = new Map<string, { owner: string; assetId: string }>();
    for (const change of changes) {
      for (const match of (change.after ?? '').matchAll(pattern)) {
        refs.set(match[0], { owner: match[1]!, assetId: match[2]! });
      }
    }
    // Only uuid-shaped ids can be site images (the owner's message files sit under `_log/`, YA2.4).
    const ours = [...refs].filter(
      ([, ref]) => ref.owner === projectId && UUID_RE.test(ref.assetId),
    );
    const known = new Set(
      ours.length === 0
        ? []
        : (
            await manager.getRepository(AssetEntity).find({
              where: { projectId, id: In(ours.map(([, ref]) => ref.assetId)) },
              select: { id: true },
            })
          ).map((asset) => asset.id),
    );
    return [...refs]
      .filter(([, ref]) => ref.owner !== projectId || !known.has(ref.assetId))
      .map(([url]) => url);
  }

  /**
   * YOUR-AI-PLAN YA2.1: the files changed since a version the owner's preview showed (a message's reference), up to
   * now; null when that version isn't in the project's line any more (undone, or too far back to tell).
   */
  async filesChangedSince(projectId: string, versionId: string): Promise<Set<string> | null> {
    const project = await this.projects.findOne({
      where: { id: projectId },
      select: { id: true, codeVersionId: true },
    });
    if (!project) return null;
    return this.pathsChangedSince(
      this.dataSource.manager,
      projectId,
      project.codeVersionId,
      versionId,
    );
  }

  /** Paths touched by the versions after `baseVersionId` up to `headId`; null when the base isn't an ancestor. */
  private async pathsChangedSince(
    manager: EntityManager,
    projectId: string,
    headId: string | null,
    baseVersionId: string | null,
  ): Promise<Set<string> | null> {
    const paths = new Set<string>();
    let cursor = headId;
    for (let steps = 0; cursor && cursor !== baseVersionId && steps < 200; steps += 1) {
      // eslint-disable-next-line no-await-in-loop -- walking the version chain one parent at a time
      const version = await manager
        .getRepository(CodeVersionEntity)
        .findOne({ where: { id: cursor, projectId } });
      if (!version) {
        return null;
      }
      for (const change of version.files) {
        paths.add(change.path);
      }
      cursor = version.parentVersionId;
    }
    return cursor === baseVersionId ? paths : null;
  }

  private async loadFiles(manager: EntityManager, projectId: string): Promise<Map<string, string>> {
    const rows = await manager.getRepository(ProjectFileEntity).find({ where: { projectId } });
    return new Map(rows.map((row) => [row.path, row.content]));
  }

  private toSuccess(version: CodeVersionEntity, themeChanged: boolean): EditSuccess {
    return {
      ok: true,
      versionId: version.id,
      contentVersion: version.contentVersion,
      summary: version.summary,
      paths: version.files.map((change) => change.path),
      affectedSectionIds: version.affectedSectionIds,
      themeChanged,
      redirects: renamesIn(version),
    };
  }

  /** C2.3: Undo. Restores every file the version touched, unless one changed again since (a conflict). */
  /** `runId`: the agent's revert_change, so locks hold (CE1.13.3). */
  async revert(
    projectId: string,
    ownerId: string,
    versionId: string,
    runId?: string,
  ): Promise<EditResult> {
    const target = await this.versions.findOne({ where: { id: versionId, projectId } });
    if (!target) {
      throw new NotFoundException();
    }
    if (target.revertedAt) {
      return {
        ok: false,
        code: 'NOTHING_CHANGED',
        message: 'That change was already undone.',
        diagnostics: [],
      };
    }
    const result = await this.restore(projectId, ownerId, target, 'before', {
      source: 'REVERT',
      summary: `Undid: ${target.summary}`,
      ...(runId ? { runId } : {}),
    });
    if (result.ok) {
      await this.versions.update(target.id, { revertedAt: new Date() });
    }
    return result;
  }

  /**
   * MCP-FIRST-PLAN MF11.8: a card's Undo. Reverts the given saved changes newest first, one at a time through `revert`
   * (each its own version, so each stays redoable), skipping those already undone. Stops at the first that can't be
   * undone (a later change touched the same files) and says which. Unknown ids are a 404, like `revert`.
   */
  async revertMany(
    projectId: string,
    ownerId: string,
    versionIds: readonly string[],
  ): Promise<RevertManyResponse> {
    const ids = [...new Set(versionIds)];
    const rows = await this.versions.find({ where: { projectId, id: In(ids) } });
    if (rows.length !== ids.length) {
      throw new NotFoundException();
    }
    const newestFirst = rows.toSorted(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id),
    );
    const undone: string[] = [];
    let contentVersion: number | null = null;
    for (const row of newestFirst) {
      if (row.revertedAt) continue;
      // oxlint-disable-next-line no-await-in-loop -- in order: each undo builds on the one before
      const result = await this.revert(projectId, ownerId, row.id);
      if (!result.ok) {
        return {
          undone,
          stopped: { versionId: row.id, code: result.code, message: result.message },
          contentVersion,
        };
      }
      undone.push(row.id);
      contentVersion = result.contentVersion;
    }
    return { undone, stopped: null, contentVersion };
  }

  /**
   * MF11.8: a card's Redo after its Undo: the given changes that are undone, put back oldest first through `redo`,
   * stopping at the first that can't be (a later change touched the same files). Unknown ids are a 404.
   */
  async redoMany(
    projectId: string,
    ownerId: string,
    versionIds: readonly string[],
  ): Promise<RedoManyResponse> {
    const ids = [...new Set(versionIds)];
    const rows = await this.versions.find({ where: { projectId, id: In(ids) } });
    if (rows.length !== ids.length) {
      throw new NotFoundException();
    }
    const oldestFirst = rows.toSorted(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
    );
    const redone: string[] = [];
    let contentVersion: number | null = null;
    for (const row of oldestFirst) {
      if (!row.revertedAt) continue;
      // oxlint-disable-next-line no-await-in-loop -- in order: each redo builds on the one before
      const result = await this.redo(projectId, ownerId, row.id);
      if (!result.ok) {
        return {
          redone,
          stopped: { versionId: row.id, code: result.code, message: result.message },
          contentVersion,
        };
      }
      redone.push(row.id);
      contentVersion = result.contentVersion;
    }
    return { redone, stopped: null, contentVersion };
  }

  /** Redo after an Undo: re-applies the version's "after" contents. */
  async redo(projectId: string, ownerId: string, versionId: string): Promise<EditResult> {
    const target = await this.versions.findOne({ where: { id: versionId, projectId } });
    if (!target) {
      throw new NotFoundException();
    }
    const result = await this.restore(projectId, ownerId, target, 'after', {
      source: 'REVERT',
      summary: `Redid: ${target.summary}`,
    });
    if (result.ok) {
      await this.versions.update(target.id, { revertedAt: null });
    }
    return result;
  }

  private async restore(
    projectId: string,
    ownerId: string,
    target: CodeVersionEntity,
    side: 'before' | 'after',
    meta: EditMeta,
  ): Promise<EditResult> {
    const current = await this.readFiles(projectId);
    const other = side === 'before' ? 'after' : 'before';
    // The managed scaffold is regenerated from site.json on every change, so it's never restored by hand.
    // EB3.5: nor is the Supabase side: undoing code never changes the owner's database, so what follows it stays too.
    const supabase = backendModeOf(current) === 'supabase';
    const changes = target.files.filter(
      (change) => !isManagedPath(change.path) && !(supabase && isBackendPlatformPath(change.path)),
    );
    if (changes.length === 0 && supabase) {
      return {
        ok: false,
        code: 'NOTHING_CHANGED',
        message: BACKEND_UNDO_NOTE,
        hint: 'Make another change to the database to put it back.',
        diagnostics: [],
      };
    }
    const conflict = changes.find((change) => (current.get(change.path) ?? null) !== change[other]);
    if (conflict) {
      return {
        ok: false,
        code: 'CONFLICT',
        message: `${conflict.path} was changed again after this, so it can't be undone automatically.`,
        hint: 'Ask in the chat to change it back instead.',
        diagnostics: [],
      };
    }
    const edits: FileEdit[] = changes.map((change) =>
      change[side] === null
        ? { kind: 'delete', path: change.path }
        : { kind: 'write', path: change.path, content: change[side] },
    );
    return this.applyEdits(projectId, ownerId, edits, meta);
  }

  async listVersions(projectId: string, limit = 50): Promise<CodeVersionEntity[]> {
    return this.versions.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async getVersion(projectId: string, versionId: string): Promise<CodeVersionEntity | null> {
    return this.versions.findOne({ where: { id: versionId, projectId } });
  }

  /** The whole file tree at a version (for publishing and history), rebuilt by replaying versions backwards. */
  async filesAt(projectId: string, versionId: string): Promise<Map<string, string>> {
    const files = await this.readFiles(projectId);
    const head = await this.head(projectId);
    let cursor = head.versionId;
    while (cursor && cursor !== versionId) {
      // eslint-disable-next-line no-await-in-loop -- walking the version chain one parent at a time
      const version = await this.versions.findOne({ where: { id: cursor, projectId } });
      if (!version) {
        throw new NotFoundException(`Version ${versionId} is not in this project's history`);
      }
      for (const change of version.files) {
        if (change.before === null) {
          files.delete(change.path);
        } else {
          files.set(change.path, change.before);
        }
      }
      cursor = version.parentVersionId;
    }
    if (cursor !== versionId) {
      throw new NotFoundException(`Version ${versionId} is not in this project's history`);
    }
    return files;
  }
}

function diff(before: Map<string, string>, after: Map<string, string>): CodeVersionFileChange[] {
  const changes: CodeVersionFileChange[] = [];
  for (const [path, content] of after) {
    const previous = before.get(path) ?? null;
    if (previous !== content) {
      changes.push({ path, before: previous, after: content });
    }
  }
  for (const [path, content] of before) {
    if (!after.has(path)) {
      changes.push({ path, before: content, after: null });
    }
  }
  return changes;
}

/** The pages a saved version moved (from its `site.json` change), for the tool result. */
function renamesIn(version: CodeVersionEntity): Redirect[] | undefined {
  const change = version.files.find((file) => file.path === SITE_MANIFEST_PATH);
  if (!change?.before || !change.after) {
    return undefined;
  }
  const renames = pageRenames(change.before, change.after);
  return renames.length > 0 ? renames : undefined;
}
