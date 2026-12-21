import { OrngBotIntegrationService } from '../../integrations/orngbot/orngbot-integration.service';
import { backendOf } from '@repo/shared/backend';
import { isCodeFilePath, THEME_PATH, ThemeSchema, withAccessibleContrast } from '@repo/shared';
import {
  type AddPageInput,
  AddPageInputSchema,
  type CheckSiteInput,
  CheckSiteInputSchema,
  type DeleteFileInput,
  DeleteFileInputSchema,
  type EditFilesInput,
  EditFilesInputSchema,
  type LayoutExamplesInput,
  LayoutExamplesInputSchema,
  type ListFilesInput,
  ListFilesInputSchema,
  type ListRecentChangesInput,
  ListRecentChangesInputSchema,
  type ReadFileInput,
  ReadFileInputSchema,
  type RemovePageInput,
  RemovePageInputSchema,
  type RenameFileInput,
  RenameFileInputSchema,
  type RevertChangeInput,
  RevertChangeInputSchema,
  type UpdatePageSettingsInput,
  UpdatePageSettingsInputSchema,
  type UpdateThemeInput,
  UpdateThemeInputSchema,
  type WriteFilesInput,
  WriteFilesInputSchema,
} from '@repo/shared/tools';
import {
  activeRequirements,
  APP_SCHEMA_PATH,
  effectiveKind,
  isProductFirst,
} from '@repo/shared/app';
import { FeatureIntentService } from '../../apps/feature-intent.service';
import { StoreContractService } from '../../apps/store/store-contract';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { APP_DOC_PATH, APP_TYPES_PATH, AppDocService } from '../../apps/app-doc.service';
import { AppRecordsService } from '../../apps/app-records.service';
import { notAllowed } from '../../chat/tools/tool-executor';
import { AgentTool } from '../../chat/tools/agent-tool.decorator';
import type {
  AgentTool as IAgentTool,
  ToolContext,
  ToolResult,
} from '../../chat/tools/agent-tool.interface';
import { REMOVES_CONTENT_RE } from '../../agent/tools/approval-policy';
import { siteListing } from '../site-listing';
import type { ProjectEntity } from '../../database/entities';
import {
  CodeStoreService,
  type EditMeta,
  type EditResult,
  type FileEdit,
} from '../code-store.service';
import type { HeldFile } from '../save-gate';
import { describeSchemaFixes } from '../schema-follow';
import { formatCode } from '../convert/format';
import { elementAnchor, likelyRegion } from '../edit-anchor';
import { draftFor, dropDraft, editedPaths, keepDraft, withDraft } from './edit-drafts';
import { FindUsagesTool, SearchFilesTool } from './search.tools';
import {
  addPageEdits,
  formatDiagnostics,
  layoutExamples,
  removePageEdits,
  SiteEditError,
  updatePageSettingsEdits,
} from './site-edits';
import { kitStylesFor } from '../kit-styles';
import { copyProblems } from '../copy-lint';
import { usesTailwind } from '../build/tailwind';
import { LEGAL_PAGE_TYPE, legalPageExamples } from '../legal-page';

const READ_DEFAULT_LINES = 400;

/** Removes `import X from '…/X'` and `<X />` for a component file from every file that uses it. */
/** A component's file is being deleted: its import and tags come off every file that uses it, in the same save.
 * Shared with the MCP server's `delete_file` (MCP-SERVER-PLAN MC11.3), moved without a change. */
export async function detachComponent(
  files: Map<string, string>,
  path: string,
): Promise<FileEdit[]> {
  const name = /([A-Za-z0-9_]+)\.tsx$/.exec(path)?.[1];
  if (!name) {
    return [];
  }
  const importRe = new RegExp(`^import (\\w+) from '[./]+(?:[\\w/]*/)?${name}';\\n`, 'm');
  const edits: FileEdit[] = [];
  for (const [file, content] of files) {
    const match = importRe.exec(content);
    if (file === path || !match) {
      continue;
    }
    const local = match[1]!;
    const next = content
      .replace(importRe, '')
      .replaceAll(new RegExp(`^\\s*<${local}\\s*/>\\n`, 'gm'), '')
      .replaceAll(new RegExp(`<${local}\\s*/>`, 'g'), '');
    // eslint-disable-next-line no-await-in-loop -- only the page or layout files that import the component
    edits.push({ kind: 'write', path: file, content: await formatCode(next, file) });
  }
  return edits;
}

export function meta(
  ctx: ToolContext,
  summary: string,
  reason?: string,
  allowLeadFormRemoval?: boolean,
): EditMeta {
  return {
    source: 'AI',
    summary,
    reason,
    allowLeadFormRemoval,
    runId: ctx.runId,
    toolCallId: ctx.toolCallId,
    userId: ctx.user.id,
  };
}

/** Every code mutation answers the model in the shape the harness already understands (`changeSetId` is the
 * version id, so step rows, Undo and the changelog work unchanged). */
/** Section files that no other file imports (`./Hero`, `../sections/Hero`, with or without the extension). */
function unusedSectionFiles(files: Map<string, string>): string[] {
  const sections = [...files.keys()].filter((path) => /^src\/sections\/[^/]+\.tsx$/.test(path));
  return sections.filter((path) => {
    const name = path.slice('src/sections/'.length, -'.tsx'.length);
    const imported = new RegExp(
      `from\\s+['"](?:\\.{1,2}/)+(?:sections/)?${name.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.tsx)?['"]`,
    );
    return ![...files].some(([other, content]) => other !== path && imported.test(content));
  });
}

/** Pages (from site.json) whose own file renders no section: no section import and no `data-section-id`. The
 * layout's header and footer don't count. */
function emptyPages(files: Map<string, string>): { path: string; file: string }[] {
  let pages: { path?: unknown; file?: unknown; render?: unknown }[] = [];
  try {
    const site = JSON.parse(files.get('site.json') ?? '{}') as { pages?: unknown };
    pages = Array.isArray(site.pages) ? (site.pages as typeof pages) : [];
  } catch {
    return [];
  }
  return pages.flatMap((page) => {
    if (typeof page.path !== 'string' || typeof page.file !== 'string') {
      return [];
    }
    if ('render' in page && page.render === 'app') return [];
    const source = files.get(page.file);
    const rendersSections =
      source === undefined ||
      /from\s+['"][^'"]*sections\//.test(source) ||
      source.includes('data-section-id') ||
      /<section\b/.test(source);
    return rendersSections ? [] : [{ path: page.path, file: page.file }];
  });
}

/** R1.2: what makes a site that builds still look empty: a page with no sections, a section no page uses. */
/** BQ11.6: a TabsContent whose \`value\` no TabsTrigger in the same file has never shows. Literal values only. */
export function tabsProblems(files: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  for (const [path, source] of files) {
    if (!path.endsWith('.tsx') || !source.includes('<TabsContent')) continue;
    const values = (tag: string) =>
      [...source.matchAll(new RegExp(`<${tag}\\b[^>]*?\\bvalue=["']([^"']+)["']`, 'g'))].map(
        (match) => match[1]!,
      );
    const triggers = new Set(values('TabsTrigger'));
    for (const value of values('TabsContent')) {
      if (!triggers.has(value)) {
        problems.push(
          `${path}: <TabsContent value="${value}"> has no <TabsTrigger value="${value}">, so it never shows. Give it a trigger, or fix its value to match one.`,
        );
      }
    }
  }
  return problems;
}

export function structureProblems(files: Map<string, string>): string[] {
  return [
    ...tabsProblems(files),
    ...emptyPages(files).map(
      (page) =>
        `Page ${page.path} (${page.file}) shows no sections: import the section files into it and render them.`,
    ),
    ...unusedSectionFiles(files).map(
      (path) => `${path} isn't used on any page: import and render it in a page (or delete it).`,
    ),
  ];
}

/** The build refused site.json pages whose files aren't written yet (a whole app's pages listed up front, CB21). */
const MISSING_PAGE_FILE_RE = /Page \S+ points to \S+, which doesn't exist/;
const MISSING_PAGE_FILE_HINT =
  "site.json may only list pages whose files exist. Either write those page files in this same call, or take the pages out of site.json for now and add each one later, in the call that writes its file. Don't send this call again unchanged.";

/** CHAT-RELIABILITY-PLAN R1.1: a batch is all or nothing. Say so with the file names, or a model re-sends only the
 * file that failed and believes the others were saved. A batch the build rejected is kept as a draft for the run,
 * so the fix is only the files that need it. */
function unsavedNote(paths: string[], drafted: boolean): string | undefined {
  const unique = [...new Set(paths)];
  if (drafted) {
    return `Nothing was saved yet, but these ${unique.length} file${unique.length === 1 ? ' is' : 's are'} kept as a draft for this turn: ${unique.join(', ')}. Fix every error listed above, sending only the files you change (write_files, or edit_files with exact text from your draft); the rest of the draft goes with them and everything is saved together once it builds.`;
  }
  return unique.length > 1
    ? `None of these ${unique.length} files were saved: ${unique.join(', ')}. Fix the error and send all ${unique.length} again in one call.`
    : undefined;
}

/** BUILD-REVIEW J2: the files a save held back, one line each (the file, the line, what's wrong), then the files that
 * only wait for a held app/schema.json in one sentence, then how to fix them: the instruction a refusal would give. */
export function heldSummary(held: readonly HeldFile[]): string {
  const own = held.filter((file) => !file.waitsFor);
  const waiting = held.filter((file) => file.waitsFor);
  const lines = own.map((file) => {
    const first = file.diagnostics[0];
    return `${file.path} was not saved (kept as a draft)${first?.line ? `: line ${first.line}` : ''}${first ? `: ${first.message.replace(/\.$/, '')}` : ''}.`;
  });
  for (const schema of new Set(waiting.map((file) => file.waitsFor!))) {
    const names = waiting.filter((file) => file.waitsFor === schema).map((file) => file.path);
    const list =
      names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
    lines.push(
      `${list} ${names.length > 1 ? 'use' : 'uses'} what ${schema} defines, so ${names.length > 1 ? 'they wait' : 'it waits'} for it in the draft: fix ${schema} only, and ${names.length > 1 ? 'they are' : 'it is'} saved with it.`,
    );
  }
  const hints = [...new Set(own.flatMap((file) => file.hints ?? []))];
  if (hints.length > 0) {
    lines.push(`How to fix: ${hints.join(' ')}`);
  }
  return lines.join(' ');
}

export function toToolResult(
  result: EditResult,
  extra: Record<string, unknown> = {},
  paths: string[] = [],
  drafted = false,
): ToolResult {
  if (!result.ok && result.code === 'NOTHING_CHANGED') {
    // AI-COST-PLAN Q1.3: not a failed edit (which sends the model back to retry the same thing), but not a change
    // either, so a reply claiming one is still caught.
    return {
      ok: false,
      error: {
        code: 'NO_CHANGE',
        message: `${result.message} Nothing on the site changed.`,
        hint: "If the site already looks like that, move on. Otherwise check the input actually sets what the owner asked (e.g. the colour value), and don't tell the owner it's done unless a change went through.",
      },
    };
  }
  if (result.ok) {
    return {
      ok: true,
      // BUILD-REVIEW J2: files held back first, so a partial save isn't read as everything saved.
      ...(result.held && result.held.length > 0
        ? {
            notSaved: `${heldSummary(result.held)} Fix ${result.held.filter((file) => !file.waitsFor).length === 1 ? 'it' : 'them'} with edit_files (read_file shows the draft); everything else is saved, so don't send it again.`,
          }
        : {}),
      // J1/J2: what the save changed by itself (the autofix's notes, fields renamed or added), so the next edit
      // builds on it instead of undoing it.
      ...((result.fixNotes?.length ?? 0) + (result.schemaFixes?.length ?? 0) > 0
        ? {
            savedWithNotes: [
              ...(result.fixNotes ?? []),
              ...describeSchemaFixes(result.schemaFixes ?? []),
            ],
          }
        : {}),
      summary: result.summary,
      changeSetId: result.versionId,
      affectedSectionIds: result.affectedSectionIds,
      themeChanged: result.themeChanged,
      settingsChanged: false,
      contentVersion: result.contentVersion,
      files: result.paths,
      // AS1.7.6: so the reply can tell the owner old links keep working.
      ...(result.redirects
        ? {
            redirects: result.redirects
              .map((r) => `Old links to ${r.fromPath} now go to ${r.toPath} once published.`)
              .join(' '),
          }
        : {}),
      ...extra,
    };
  }
  return {
    ok: false,
    error: {
      code: result.code,
      message: result.message,
      // J9: how many problems the build found, for the owner's progress line.
      ...(result.code === 'BUILD_FAILED' ? { problems: result.diagnostics.length } : {}),
      hint:
        [
          result.hint ??
            (result.diagnostics.length > 0
              ? formatDiagnostics(result.diagnostics).join('\n')
              : undefined),
          MISSING_PAGE_FILE_RE.test(result.message) ? MISSING_PAGE_FILE_HINT : undefined,
          unsavedNote(paths, drafted),
        ]
          .filter(Boolean)
          .join('\n') || undefined,
    },
  };
}

export function editFailure(error: unknown): ToolResult {
  if (error instanceof SiteEditError) {
    return { ok: false, error: { code: 'EDIT_FAILED', message: error.message, hint: error.hint } };
  }
  throw error;
}

@Injectable()
@AgentTool()
export class ListFilesTool implements IAgentTool<ListFilesInput> {
  readonly name = 'list_files';
  readonly description =
    "List the site's pages, its folders and every file of its code (React components, CSS, JSON data). Start here before editing. Managed files are read-only.";
  readonly input = ListFilesInputSchema;
  readonly kind = 'read';

  constructor(
    private readonly store: CodeStoreService,
    private readonly moduleRef: ModuleRef,
  ) {}

  label(): string {
    return 'Looking at your site…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    // MCP-SERVER-PLAN 4.6: the listing is shared with the MCP server's `list_files` (moved, unchanged).
    return { ok: true, ...siteListing(await this.store.readFiles(ctx.project.id)) };
  }
}

@Injectable()
@AgentTool()
export class ReadFileTool implements IAgentTool<ReadFileInput> {
  readonly name = 'read_file';
  readonly description =
    'Read a file of the site with line numbers. Read a file before editing it unless its current code is already in front of you; copy text for edit_files exactly as shown (without the line-number prefix).';
  readonly input = ReadFileInputSchema;
  readonly kind = 'read';
  /** AGENT-QUALITY-PLAN AQ1.1: the whole file (up to the 400 lines a read returns), never a cut copy to edit from. */
  readonly maxResultChars = 60_000;

  constructor(
    private readonly store: CodeStoreService,
    private readonly moduleRef: ModuleRef,
  ) {}

  label(): string {
    return 'Reading your site…';
  }

  async execute(ctx: ToolContext, input: ReadFileInput): Promise<ToolResult> {
    // A file in the unsaved draft reads as the draft has it: that's the text the next edit_files must match.
    const draft = draftFor(ctx.runId);
    const saved = await this.store.readFiles(ctx.project.id);
    const files = draft.length > 0 ? withDraft(saved, draft) : saved;
    const drafted = draft.length > 0 && editedPaths(draft).includes(input.path);
    let content = files.get(input.path);
    // DY2.7: the generated backend description and types, built now so they're never stale.
    if (content === undefined && (input.path === APP_DOC_PATH || input.path === APP_TYPES_PATH)) {
      content = (
        await this.moduleRef.get(AppDocService, { strict: false }).generated(ctx.project.id, files)
      ).get(input.path);
    }
    if (content === undefined) {
      return {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `${input.path} doesn't exist.`,
          hint: 'Call list_files to see the real file names.',
        },
      };
    }
    const lines = content.split('\n');
    const start = (input.offset ?? 1) - 1;
    const end = Math.min(lines.length, start + (input.limit ?? READ_DEFAULT_LINES));
    const numbered = lines
      .slice(start, end)
      .map((line, index) => `${String(start + index + 1).padStart(4)}| ${line}`)
      .join('\n');
    const kitStyles = input.path.startsWith('src/')
      ? kitStylesFor(content, undefined, usesTailwind(files))
      : null;
    return {
      ok: true,
      path: input.path,
      totalLines: lines.length,
      content: numbered,
      ...(end < lines.length
        ? { more: `Lines ${end + 1}-${lines.length} not shown; pass offset.` }
        : {}),
      ...(drafted
        ? { draft: 'Unsaved draft: saved together with your next edit once it builds.' }
        : {}),
      // Built-in CSS behind this file's classes: it's part of how the section looks, and it's overridable
      // (inline style, `--overlay`, or a rule in src/styles.css) even though it isn't in the site's files.
      ...(kitStyles ? { kitStyles } : {}),
    };
  }
}

/** Kit CSS budget for `layout_examples`: every variant of a type (~4–5) together. */
const LAYOUT_KIT_STYLES_CHARS = 4_000;

@Injectable()
@AgentTool()
export class LayoutExamplesTool implements IAgentTool<LayoutExamplesInput> {
  readonly name = 'layout_examples';
  readonly description =
    "The ready-made layouts of a section type (e.g. hero: centered, split with photo, photo background, editorial, bold statement) as working code filled with this business's details, plus the built-in CSS they use. Keep the kit class names you adopt (their CSS comes with them, including the desktop grid). Empty image spots (`image-missing`) are photo slots: fill them with the owner's or stock photos. Use it for a structurally new layout, then adapt the code in write_files; don't copy it unchanged. Type `legal-page`: privacy policy and terms pages, with the facts about what this platform collects; always use it before writing either page.";
  readonly input = LayoutExamplesInputSchema;
  readonly kind = 'read';
  /** AQ1.1: every variant's code (a type's examples run to 13,000 characters). */
  readonly maxResultChars = 40_000;

  constructor(
    private readonly orngbot: OrngBotIntegrationService,
    private readonly store: CodeStoreService,
  ) {}

  label(): string {
    return 'Looking at layouts…';
  }

  async execute(ctx: ToolContext, input: LayoutExamplesInput): Promise<ToolResult> {
    if (input.type === LEGAL_PAGE_TYPE) {
      return {
        ok: true,
        type: input.type,
        ...legalPageExamples(ctx.project.siteSettings, {
          // ORNGBOT-APP-PLAN BA7: the OrngBot popup is on this site.
          assistant: Boolean(await this.orngbot.forRender(ctx.project)),
          supabase: backendOf(await this.store.readFiles(ctx.project.id)) !== null,
        }),
      };
    }
    const examples = await layoutExamples(ctx.project, input.type);
    const kitStyles = kitStylesFor(
      examples.map((example) => example.code).join('\n'),
      LAYOUT_KIT_STYLES_CHARS,
    );
    return { ok: true, type: input.type, examples, ...(kitStyles ? { kitStyles } : {}) };
  }
}

export abstract class MutatingCodeTool<I> implements IAgentTool<I> {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly input: IAgentTool<I>['input'];
  readonly kind = 'mutate';
  /** AQ1.1: a failed edit's hint carries the file as it is now and every build error; the model fixes from it. */
  readonly maxResultChars = 24_000;

  constructor(protected readonly store: CodeStoreService) {}

  abstract label(input: I): string;
  protected abstract edits(
    ctx: ToolContext,
    input: I,
    files: Map<string, string>,
  ): Promise<{
    edits: FileEdit[];
    summary: string;
    reason?: string;
    extra?: Record<string, unknown>;
    /** Set by deletes the owner approved (approval-policy), the only way the AI may drop the last lead form. */
    approvedRemoval?: boolean;
  }>;

  async execute(ctx: ToolContext, input: I): Promise<ToolResult> {
    try {
      // A batch the build gate rejected earlier in this run is replayed under this edit (edit-drafts.ts).
      const draft = draftFor(ctx.runId);
      const saved = await this.store.readFiles(ctx.project.id);
      const files = draft.length > 0 ? withDraft(saved, draft) : saved;
      const { edits, summary, reason, extra, approvedRemoval } = await this.edits(
        ctx,
        input,
        files,
      );
      const all = [...draft, ...edits];
      const result = await this.store.applyEdits(ctx.project.id, ctx.user.id, all, {
        ...meta(ctx, summary, reason, approvedRemoval),
        // BUILD-REVIEW J2: the schema follows the pages, and the files that build are saved.
        saveWhatBuilds: true,
      });
      let copyWarnings: string[] = [];
      if (result.ok) {
        // J2: files held back stay the run's draft, so the next edit fixes only them.
        if (result.draft && result.draft.length > 0) {
          keepDraft(
            ctx.runId,
            result.draft.map((file) => ({ kind: 'write' as const, ...file })),
            heldSummary(result.held ?? []),
          );
        } else {
          dropDraft(ctx.runId);
        }
        // BQ5.5: what makes the saved copy look unfinished or made up, named so the next write fixes it.
        copyWarnings = copyProblems(await this.store.readFiles(ctx.project.id), result.paths);
      } else if (result.code === 'BUILD_FAILED') {
        // K3.7: a new file at a name the site can't save (a model's "placeholder") is never kept: the gate drops it
        // anyway, and a draft of only those made every later write fail the same way.
        const keep = all.filter(
          (edit) => edit.kind !== 'write' || saved.has(edit.path) || isCodeFilePath(edit.path),
        );
        if (keep.length > 0) {
          keepDraft(ctx.runId, keep, result.message);
        } else {
          dropDraft(ctx.runId);
        }
      }
      return toToolResult(
        result,
        copyWarnings.length > 0
          ? {
              ...extra,
              copyWarnings: [
                ...copyWarnings,
                'Saved, but fix these in your next write (owner-only facts come from the site settings).',
              ],
            }
          : extra,
        editedPaths(all),
        !result.ok && result.code === 'BUILD_FAILED',
      );
    } catch (error) {
      return editFailure(error);
    }
  }
}

@Injectable()
@AgentTool()
export class EditFilesTool extends MutatingCodeTool<EditFilesInput> {
  readonly name = 'edit_files';
  readonly description =
    // AGENT-QUALITY-PLAN AQ1.6: self-contained. It said "Same rules as edit_file", a tool no lane has, so the rules
    // were never in front of the model.
    'Change one or more files by exact text replacement, saved together as one change with one Undo. Each `oldText` must appear exactly once in its file (copy a few whole lines from the file as it is now, without line numbers, to make it unique) unless `replaceAll`. To add to the end of a file (new CSS rules, a new entry), send `append: true` with `newText` and no `oldText`. The site is rebuilt before saving; if it would break, nothing is saved and you get the errors to fix. `summary` is what the owner sees, in plain words ("Made the hero background dark blue").';
  readonly input = EditFilesInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: EditFilesInput): string {
    return `${input.summary}…`;
  }

  protected async edits(_ctx: ToolContext, input: EditFilesInput, files: Map<string, string>) {
    // EN5: an edit with neither oldText nor append replaces the one element its newText rewrites, when that's
    // certain; otherwise the refusal shows the lines it most likely meant.
    const notes: string[] = [];
    const sent = input.edits.map((edit) => {
      if (edit.oldText || edit.append) {
        return edit;
      }
      const anchor = elementAnchor(files, edit.newText, edit.path);
      if (!anchor) {
        throw missingOldText(files, edit);
      }
      notes.push(
        `No oldText was sent, so lines ${anchor.startLine}-${anchor.endLine} of ${anchor.path} were replaced: the only element that opens with newText's first line. Send oldText next time.`,
      );
      return { ...edit, path: anchor.path, oldText: anchor.oldText };
    });
    // BQ9: an edit without a path is for the one file its oldText is in.
    const pathOf = (edit: EditFilesInput['edits'][number]): string => {
      if (edit.path) {
        return edit.path;
      }
      const holders = edit.oldText
        ? [...files].filter(([, content]) => content.includes(edit.oldText!)).map(([path]) => path)
        : [];
      if (holders.length === 1) {
        return holders[0]!;
      }
      throw new SiteEditError(
        holders.length > 1
          ? `An edit has no path, and its oldText is in ${holders.slice(0, 4).join(', ')}.`
          : 'An edit has no path, and its oldText is in no file.',
        'Give each edit the path of the file it changes.',
      );
    };
    // A no-op item (same old and new text) is skipped rather than failing the whole batch.
    // oxlint-disable-next-line oxc/no-map-spread -- Keep the tool input's edits unchanged.
    const withPaths = sent.map((edit) => ({ ...edit, path: pathOf(edit) }));
    const real = withPaths.filter((edit) => edit.append || edit.oldText !== edit.newText);
    // BQ1.6: appends to one file build on each other, in order.
    const appended = new Map<string, string>();
    return {
      extra: notes.length > 0 ? { note: notes.join(' ') } : undefined,
      edits: (real.length > 0 ? real : withPaths).map((edit) => {
        if (edit.append) {
          const before = (appended.get(edit.path) ?? files.get(edit.path) ?? '').trimEnd();
          const content = `${before}${before ? '\n\n' : ''}${edit.newText.trim()}\n`;
          appended.set(edit.path, content);
          return { kind: 'write' as const, path: edit.path, content };
        }
        if (!edit.oldText) {
          throw new SiteEditError(
            `The edit to ${edit.path} has no oldText.`,
            'Copy the exact text to replace into oldText, or send append: true to add newText at the end of the file.',
          );
        }
        return {
          kind: 'replace' as const,
          path: edit.path,
          old: edit.oldText,
          new: edit.newText,
          replaceAll: edit.replaceAll,
        };
      }),
      summary: input.summary,
      reason: input.reason,
    };
  }
}

/** EN5: an edit with no oldText (and no element it clearly rewrites) is refused with the lines it most likely meant,
 * so the retry copies oldText from them instead of resending the same call. */
function missingOldText(
  files: ReadonlyMap<string, string>,
  edit: EditFilesInput['edits'][number],
): SiteEditError {
  const region = likelyRegion(files, edit.newText, edit.path);
  return new SiteEditError(
    edit.path
      ? `The edit to ${edit.path} has no oldText, so there is nothing to replace.`
      : 'An edit has no oldText and no path, so there is nothing to replace.',
    `Send each edit with path, oldText (a few whole lines copied exactly from the file) and newText, or append: true to add newText at the end of a file.${
      region
        ? `\nThe lines it most likely changes, ${region.path} from line ${region.startLine}:\n${region.text}`
        : ' read_file the file first if you need its current text.'
    }`,
  );
}

@Injectable()
@AgentTool()
export class WriteFilesTool extends MutatingCodeTool<WriteFilesInput> {
  readonly name = 'write_files';
  readonly description =
    'Create or fully rewrite several files at once, validated and saved as one change with one Undo. For an app, send site.json, its screens and its app/ files together: the backend is already provided. Include theme-aware CSS and related components. Write each file complete. Section files must keep a root element with data-section-id.';
  readonly input = WriteFilesInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: WriteFilesInput): string {
    return `${input.summary}…`;
  }

  protected async edits(_ctx: ToolContext, input: WriteFilesInput) {
    return {
      edits: await Promise.all(
        input.files.map(async (file) => ({
          kind: 'write' as const,
          path: file.path,
          content: await formatCode(file.content, file.path),
        })),
      ),
      summary: input.summary,
      reason: input.reason,
    };
  }
}

@Injectable()
@AgentTool()
export class DeleteFileTool extends MutatingCodeTool<DeleteFileInput> {
  readonly name = 'delete_file';
  readonly description =
    'Delete a file. Deleting a section file also takes it off every page (its import and tag are removed), so this is how to remove a section. Deleting sections asks the owner first.';
  readonly input = DeleteFileInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: DeleteFileInput): string {
    return `${input.summary}…`;
  }

  protected async edits(_ctx: ToolContext, input: DeleteFileInput, files: Map<string, string>) {
    return {
      edits: [
        ...(await detachComponent(files, input.path)),
        { kind: 'delete' as const, path: input.path },
      ],
      summary: input.summary,
      reason: input.reason,
      approvedRemoval: REMOVES_CONTENT_RE.test(input.path),
    };
  }
}

@Injectable()
@AgentTool()
export class RenameFileTool extends MutatingCodeTool<RenameFileInput> {
  readonly name = 'rename_file';
  readonly description =
    "Rename or move a file (e.g. into src/components/). Relative imports of it, and its own relative imports, are updated in the same change. Page files listed in site.json and managed files can't be moved.";
  readonly input = RenameFileInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: RenameFileInput): string {
    return `${input.summary}…`;
  }

  protected async edits(_ctx: ToolContext, input: RenameFileInput) {
    return {
      edits: [{ kind: 'rename' as const, from: input.from, to: input.to }],
      summary: input.summary,
      reason: input.reason,
    };
  }
}

/** Structured edit of theme.json: reliable site-wide colour/font changes with the WCAG contrast guard. */
@Injectable()
@AgentTool()
export class UpdateThemeCodeTool extends MutatingCodeTool<UpdateThemeInput> {
  readonly name = 'update_theme';
  readonly description =
    "Change the site-wide colours, fonts, corner radius or button style (theme.json). Pass only what changes. For one section's own background or text colour, edit that section's file instead (inline style or a class in src/styles.css).";
  readonly input = UpdateThemeInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(): string {
    return 'Updating the colours…';
  }

  protected async edits(_ctx: ToolContext, input: UpdateThemeInput, files: Map<string, string>) {
    const current = ThemeSchema.parse(JSON.parse(files.get(THEME_PATH) ?? '{}'));
    const patch = input.theme;
    let colors = { ...current.colors, ...patch.colors };
    const fixed = withAccessibleContrast(colors);
    colors = fixed.colors;
    // CN5.2: a font picked here replaces the Google family a clone or import set for that slot.
    const googleFonts = current.googleFonts && {
      ...current.googleFonts,
      ...(patch.fonts?.heading ? { heading: undefined } : {}),
      ...(patch.fonts?.body ? { body: undefined } : {}),
    };
    const next = ThemeSchema.parse({
      ...current,
      ...patch,
      colors,
      fonts: { ...current.fonts, ...patch.fonts },
      googleFonts:
        googleFonts && (googleFonts.heading || googleFonts.body || googleFonts.accent)
          ? googleFonts
          : undefined,
    });
    const changed = [
      patch.colors ? 'colours' : null,
      patch.fonts ? 'fonts' : null,
      patch.radius || patch.buttonStyle || patch.density ? 'style' : null,
    ].filter(Boolean);
    return {
      edits: [
        { kind: 'write' as const, path: THEME_PATH, content: `${JSON.stringify(next, null, 2)}\n` },
      ],
      summary: `Updated the site's ${changed.join(' and ') || 'theme'}`,
      reason: input.reason,
      extra:
        fixed.adjusted.length > 0
          ? {
              readabilityAdjustments: `Darkened ${fixed.adjusted.join(', ')} so text stays readable on the new colors. Mention this briefly to the owner.`,
            }
          : undefined,
    };
  }
}

@Injectable()
@AgentTool()
export class AddPageTool extends MutatingCodeTool<AddPageInput> {
  readonly name = 'add_page';
  readonly description =
    'Add a new page (e.g. /services) with the shared header and footer, register it in site.json and link it in the menu. Then fill it with write_files or edit_files.';
  readonly input = AddPageInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: AddPageInput): string {
    return `Adding the ${input.title} page…`;
  }

  protected async edits(_ctx: ToolContext, input: AddPageInput, files: Map<string, string>) {
    const { edits, file, linkedInMenu } = await addPageEdits(files, input);
    return {
      edits,
      summary: `Added the ${input.title} page`,
      reason: input.reason,
      extra: {
        file,
        linkedInMenu,
        ...(linkedInMenu || input.inNav === false
          ? {}
          : { next: 'The menu has no list to add a link to; add one in src/sections/Navbar.tsx.' }),
      },
    };
  }
}

@Injectable()
@AgentTool()
export class RemovePageTool extends MutatingCodeTool<RemovePageInput> {
  readonly name = 'remove_page';
  readonly description =
    'Remove a page (not the home page) and its menu link. Asks the owner first.';
  readonly input = RemovePageInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(input: RemovePageInput): string {
    return `Removing the ${input.path} page…`;
  }

  protected async edits(_ctx: ToolContext, input: RemovePageInput, files: Map<string, string>) {
    return {
      edits: removePageEdits(files, input.path),
      summary: `Removed the ${input.path} page`,
      reason: input.reason,
      approvedRemoval: true,
    };
  }
}

@Injectable()
@AgentTool()
export class UpdatePageSettingsTool extends MutatingCodeTool<UpdatePageSettingsInput> {
  readonly name = 'update_page_settings';
  readonly description =
    "Change a page's address, title and description (what Google shows), social image, menu label, or whether it's in the menu.";
  readonly input = UpdatePageSettingsInputSchema;

  constructor(store: CodeStoreService) {
    super(store);
  }

  label(): string {
    return 'Updating the page settings…';
  }

  protected async edits(
    _ctx: ToolContext,
    input: UpdatePageSettingsInput,
    files: Map<string, string>,
  ) {
    return {
      edits: updatePageSettingsEdits(files, input),
      summary: `Updated the ${input.path === '/' ? 'home' : input.path} page settings`,
      reason: input.reason,
    };
  }
}

/**
 * The body of the agent's `check_site`: build the site as it is now and report problems (errors, structure, a store's
 * gaps, placeholder copy) and requirement checks. Shared with the MCP server's `run_check` (MCP-SERVER-PLAN 4.6);
 * the agent's golden test (MC-T3) pins its output.
 */
export async function checkSite(
  deps: {
    store: CodeStoreService;
    intent: FeatureIntentService;
    storeContract: StoreContractService;
  },
  project: ProjectEntity,
  earlierRequirements?: ReadonlySet<string>,
) {
  const [build, files] = await Promise.all([
    deps.store.buildCurrent(project.id),
    deps.store.readFiles(project.id),
  ]);
  const unusedWithForm = unusedSectionFiles(files).filter((path) =>
    files.get(path)?.includes('<LeadForm'),
  );
  // CHAT-RELIABILITY-PLAN R1.2: an empty page builds fine, so "builds: true" alone hides a blank site.
  const structure = structureProblems(files);
  // PROTOTYPE-QUALITY-PLAN PQ1.1: and a store builds fine with no products or no cart button.
  const store = await deps.storeContract.problems(project, files, {
    fillCatalog: !project.firstBuildCompletedAt,
  });
  const head = await deps.store.head(project.id);
  const intent = project.intakeAnswers.intent;
  const productFirst = isProductFirst(intent);
  const requirements =
    intent && effectiveKind(intent) !== 'website'
      ? activeRequirements(intent).filter((r) => !earlierRequirements?.has(r.id))
      : [];
  return {
    requirementResults: requirements.length
      ? await deps.intent.verification(
          project.id,
          head.versionId,
          requirements,
          project.userId,
          files,
        )
      : [],
    codeVersionId: head.versionId,
    builds: build.ok,
    problems: [
      ...formatDiagnostics(build.diagnostics),
      // BUILD-REVIEW J2: type mismatches no longer refuse a save; they may still show wrong.
      ...formatDiagnostics(build.warnings.slice(0, 8)).map(
        (line) => `${line} (runs, but may show wrong)`,
      ),
      ...(build.ok ? [...structure, ...store, ...copyProblems(files)] : []),
    ],
    pages: Object.keys(build.pages),
    leadForms: build.formKeys,
    // CAPABILITIES-PLAN CB5: a landing page with no photo looked unfinished (Meet Nearby's hero was a gradient box).
    // EN16: a product (store, app, tool) has no landing page to hold to that, nor a contact form.
    ...(!productFirst && build.pages['/'] !== undefined && !/<img\b/.test(build.pages['/'])
      ? {
          photos:
            'The home page has no photos. Run search_stock_photos and put a real photo in the hero (and in any card that is only a coloured box).',
        }
      : {}),
    // Apps have their own screens and accounts; a contact form is a website's concern.
    ...(build.formKeys.length === 0 &&
    !productFirst &&
    !(build.manifest?.pages ?? []).some((page) => page.render === 'app')
      ? {
          warning:
            unusedWithForm.length > 0
              ? `${unusedWithForm.join(', ')} has a <LeadForm> but no page uses it, so the site has no contact form. Publishing still works; render it on a page unless the owner doesn't want one.`
              : 'No <LeadForm> on any page, so visitors can only call or email. Publishing still works; suggest adding one unless the owner chose not to.',
        }
      : {}),
  };
}

@Injectable()
@AgentTool()
export class CheckSiteTool implements IAgentTool<CheckSiteInput> {
  readonly name = 'check_site';
  readonly description =
    'Build the site as it is now and report problems: errors, pages, what a store is missing, and placeholder copy.';
  readonly input = CheckSiteInputSchema;
  readonly kind = 'read';

  constructor(
    private readonly store: CodeStoreService,
    private readonly intent: FeatureIntentService,
    private readonly storeContract: StoreContractService,
  ) {}

  label(): string {
    return 'Checking your site…';
  }

  async execute(ctx: ToolContext): Promise<ToolResult> {
    // MCP-SERVER-PLAN 4.6: the check is shared with the MCP server's `run_check` (moved, unchanged).
    return {
      ok: true,
      ...(await checkSite(
        { store: this.store, intent: this.intent, storeContract: this.storeContract },
        ctx.project,
        ctx.earlierRequirements,
      )),
    };
  }
}

@Injectable()
@AgentTool()
export class RevertChangeCodeTool implements IAgentTool<RevertChangeInput> {
  readonly name = 'revert_change';
  readonly description = 'Undo a specific past change by its id (from list_recent_changes).';
  readonly input = RevertChangeInputSchema;
  readonly kind = 'mutate';

  constructor(
    private readonly store: CodeStoreService,
    private readonly moduleRef: ModuleRef,
  ) {}

  label(): string {
    return 'Undoing that…';
  }

  async execute(ctx: ToolContext, input: RevertChangeInput): Promise<ToolResult> {
    const version = await this.store.getVersion(ctx.project.id, input.changeSetId);
    // DYNAMIC-SITES-PLAN DY2.6: a change to the site's records (products…) has its own change set.
    const data = version ? null : await this.revertData(ctx, input.changeSetId);
    if (data) {
      return data;
    }
    if (!version) {
      return {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: 'No change with that id.',
          hint: 'Call list_recent_changes.',
        },
      };
    }
    // CE1.13.3: an undo by the agent is still the agent's edit, so locks hold.
    return toToolResult(
      await this.store.revert(ctx.project.id, ctx.user.id, version.id, ctx.runId),
    );
  }

  /** Resolved lazily: the records service lives in the apps modules, which build on this one. */
  private async revertData(ctx: ToolContext, changeSetId: string): Promise<ToolResult | null> {
    const records = this.moduleRef.get(AppRecordsService, { strict: false });
    if (!/^[0-9a-f-]{36}$/i.test(changeSetId)) {
      return null;
    }
    // TEAMS-PLAN TM8.3: a run without `customers` can't undo changes to customers' live data.
    if (
      ctx.rights &&
      !ctx.rights.has('customers') &&
      !(await records.undoableWithoutCustomers(ctx.project.id, changeSetId))
    ) {
      return notAllowed("change its customers' live data");
    }
    const result = await records.revert(ctx.project.id, changeSetId, {
      source: 'AI',
      runId: ctx.runId,
      userId: ctx.user.id,
    });
    return result
      ? {
          ok: true,
          summary: `Undid that: ${result.records.length} records back as they were`,
          changeSetId: result.changeSetId,
        }
      : null;
  }
}

@Injectable()
@AgentTool()
export class ListRecentChangesCodeTool implements IAgentTool<ListRecentChangesInput> {
  readonly name = 'list_recent_changes';
  readonly description =
    'List the most recent changes to the website, newest first, with a short summary, the files touched and their id (for revert_change).';
  readonly input = ListRecentChangesInputSchema;
  readonly kind = 'read';

  constructor(
    private readonly store: CodeStoreService,
    private readonly moduleRef: ModuleRef,
  ) {}

  label(): string {
    return 'Checking recent changes…';
  }

  async execute(ctx: ToolContext, input: ListRecentChangesInput): Promise<ToolResult> {
    const versions = await this.store.listVersions(ctx.project.id, input.limit);
    const changes: {
      changeSetId: string;
      summary: string;
      createdAt: string;
      [key: string]: unknown;
    }[] = versions.map((version) => ({
      changeSetId: version.id,
      summary: version.summary,
      files: version.files.map((change) => change.path),
      createdAt: version.createdAt.toISOString(),
      reverted: version.revertedAt !== null,
    }));
    // DYNAMIC-SITES-PLAN DY2.6: changes to the site's records too, for sites that have them.
    if ((await this.store.readFiles(ctx.project.id)).has(APP_SCHEMA_PATH)) {
      const records = this.moduleRef.get(AppRecordsService, { strict: false });
      const sets = await records.listChangeSets(ctx.project.id, input.limit, {
        // TM8.3: a run without `customers` doesn't see changes to customers' live data.
        withoutCustomers: Boolean(ctx.rights && !ctx.rights.has('customers')),
      });
      for (const set of sets) {
        changes.push({ ...set, kind: 'records' });
      }
      changes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    return { ok: true, changes: changes.slice(0, input.limit ?? changes.length) };
  }
}

export const CODE_TOOL_PROVIDERS = [
  SearchFilesTool,
  FindUsagesTool,
  ListFilesTool,
  ReadFileTool,
  LayoutExamplesTool,
  EditFilesTool,
  WriteFilesTool,
  DeleteFileTool,
  RenameFileTool,
  UpdateThemeCodeTool,
  AddPageTool,
  RemovePageTool,
  UpdatePageSettingsTool,
  CheckSiteTool,
  RevertChangeCodeTool,
  ListRecentChangesCodeTool,
];
