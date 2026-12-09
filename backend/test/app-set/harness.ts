import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { caseClash, type CodeDiagnostic, retiredFontsIn, THEME_PATH } from '@repo/shared';
import { APP_DATA_PATH, IMAGE_HOSTS, SAMPLE_DATA_FILE } from '@repo/shared/app';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { storeGuardRefusal } from '../../src/apps/store/store-contract';
import { autofix } from '../../src/code/autofix';
import { buildFixHints } from '../../src/code/build-hints';
import { SiteBuildService } from '../../src/code/build/site-build.service';
import {
  applyEdit,
  checkEditAllowed,
  EditError,
  type FileEdit,
  SAMPLE_MODE_REFUSAL,
} from '../../src/code/code-store.service';
import { formatCode } from '../../src/code/convert/format';
import { sectionsToCode } from '../../src/code/convert/sections-to-code';
import { copyProblems } from '../../src/code/copy-lint';
import { type HeldFile, runSaveGate } from '../../src/code/save-gate';
import type { SchemaFix } from '../../src/code/schema-follow';
import { kitUsageHints } from '../../src/code/kit-reference';
import { DESIGN_PACKS, renderPack } from '../../src/code/packs';
import { applySampleSchema } from '../../src/code/sample-schema';
import { syncScaffold } from '../../src/code/scaffold';
import { checkSyntax } from '../../src/code/syntax-check';

/**
 * BUILDER-ENHANCEMENTS J12 tier 0: the build gate as an AI write meets it, with no database and no model.
 *
 * `gateWrite` follows `CodeStoreService.applyEdits` for a model's `write_files` (`source: 'AI'`, `saveWhatBuilds`):
 * the edits, the scaffold, `autofix`, the syntax repair and the guards, then the gate's own pure part, `runSaveGate`
 * (J2), forgiving. No locks, interactive apps on, a product-first project (the lead form guard is off). The database
 * steps are left out: the version conflict check and `foreignImages` (this site's own asset links; fixtures use
 * only Pexels). When
 * `applyEdits` changes the steps before `runSaveGate`, change them here too.
 */

export const FIXTURES = join(__dirname, '../fixtures/app-set');

const builder = new SiteBuildService();

export interface GateResult {
  ok: boolean;
  /** `BUILD_FAILED`, `EDIT_FAILED`, `NOTHING_CHANGED`… when refused. */
  code?: string;
  message: string;
  hint: string;
  diagnostics: CodeDiagnostic[];
  /** The tree after the write: what was saved, or what would have been. */
  files: Map<string, string>;
  /** Paths the autofix changed. */
  fixed: string[];
  /** What a save hands to the finish list: the gate's type warnings, held files and copy warnings, one line each. */
  notes: string[];
  /** J2: fields renamed in pages or added to the schema in this save. */
  schemaFixes: SchemaFix[];
  /** J2: files of the write that weren't saved (kept as a draft). */
  held: HeldFile[];
  /** J2: type mismatches left in the saved files. */
  warnings: CodeDiagnostic[];
  /** J2: the held files as the write meant them: the run's next draft. */
  draft: { path: string; content: string }[];
}

function describeDiagnostics(diagnostics: CodeDiagnostic[]): string {
  const lines = diagnostics
    .slice(0, 20)
    .map(
      (d) =>
        `${d.file ?? 'site'}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}: ${d.message}`,
    );
  if (diagnostics.length > 20) {
    lines.push(`…and ${diagnostics.length - 20} more.`);
  }
  return lines.join('\n');
}

function fixHints(described: string, files: ReadonlyMap<string, string>): string {
  const usage = [...kitUsageHints(described), ...buildFixHints(described, files)];
  return usage.length > 0 ? `\nHow to use it:\n${usage.map((line) => `- ${line}`).join('\n')}` : '';
}

function refused(error: EditError, files: Map<string, string>, fixed: string[]): GateResult {
  return {
    ok: false,
    code: error.code,
    message: error.message,
    hint: error.hint ?? '',
    diagnostics: error.diagnostics,
    files,
    fixed,
    notes: [],
    schemaFixes: [],
    held: [],
    warnings: [],
    draft: [],
  };
}

/** One AI write through the gate, as `applyEdits` runs it. */
export async function gateWrite(
  current: ReadonlyMap<string, string>,
  edits: FileEdit[],
): Promise<GateResult> {
  const next = new Map(current);
  let fixed: string[] = [];
  /** J1/J2: what the JSON fixes changed that the model hears (`EditSuccess.fixNotes`). */
  const fixNotes: string[] = [];
  try {
    for (const edit of edits) {
      checkEditAllowed(edit);
      applyEdit(next, edit);
    }
    if (edits.some((edit) => (edit.kind === 'rename' ? edit.to : edit.path) === APP_DATA_PATH)) {
      throw new EditError('EDIT_FAILED', SAMPLE_MODE_REFUSAL.message, SAMPLE_MODE_REFUSAL.hint);
    }
    syncScaffold(next);
    const clash = caseClash(next.keys());
    if (clash) {
      throw new EditError(
        'EDIT_FAILED',
        `${clash[1]} and ${clash[0]} differ only in upper/lower case.`,
      );
    }
    // K1: an app on sample data gets the schema its seed and screens describe (as applyEdits does).
    const inferred = applySampleSchema(next, () => false, fixNotes);
    const touched = [
      ...edits.flatMap((edit) => (edit.kind === 'rename' ? [edit.to] : [edit.path])),
      ...inferred,
    ];
    fixed = autofix(next, touched, () => false, fixNotes);
    const syntax = await checkSyntax(next, touched, { repair: true });
    for (const path of syntax.repaired) {
      // eslint-disable-next-line no-await-in-loop -- a handful of files per edit
      next.set(path, await formatCode(next.get(path)!, path));
    }
    for (const edit of edits) {
      if (edit.kind === 'replace' && next.has(edit.path)) {
        // eslint-disable-next-line no-await-in-loop -- a handful of files per edit
        next.set(edit.path, await formatCode(next.get(edit.path)!, edit.path));
      }
    }
    const changed = [...next.keys()].filter((path) => next.get(path) !== current.get(path));
    if (changed.length === 0 && [...current.keys()].every((path) => next.has(path))) {
      throw new EditError('NOTHING_CHANGED', 'That edit left the files exactly as they were.');
    }
    const guard = storeGuardRefusal(current, next);
    if (guard) {
      throw new EditError('EDIT_FAILED', guard.message, guard.hint);
    }
    const before = retiredFontsIn(current.get(THEME_PATH));
    const retired = retiredFontsIn(next.get(THEME_PATH)).filter((font) => !before.includes(font));
    if (retired.length > 0) {
      throw new EditError('EDIT_FAILED', `${retired.join(', ')} isn't offered for new looks.`);
    }
    const gate = await runSaveGate({
      builder,
      current,
      next,
      syntaxProblems: syntax.diagnostics,
      forgiving: true,
      // As applyEdits passes them (this site's uploads are on the assets host, which fixtures don't use).
      allowedImageHosts: [...IMAGE_HOSTS, 'assets.orngpages.test'],
    });
    if (!gate.ok) {
      const described = describeDiagnostics(gate.diagnostics);
      throw new EditError(
        'BUILD_FAILED',
        gate.stage === 'syntax'
          ? `The change was not saved because these files don't parse:\n${described}`
          : `The change was not saved because the site would break:\n${described}`,
        `Fix the problem and try the edit again. Nothing was changed.${fixHints(described, next)}${fixNotes.length > 0 ? `\nAlready fixed for you (keep it that way):\n${fixNotes.map((line) => `- ${line}`).join('\n')}` : ''}`,
        gate.diagnostics,
      );
    }
    const saved = [...gate.files.keys()].filter(
      (path) => gate.files.get(path) !== current.get(path),
    );
    return {
      ok: true,
      message: 'saved',
      hint: '',
      diagnostics: [],
      files: gate.files,
      fixed,
      notes: [
        ...fixNotes.map((line) => `fixed ${line}`),
        ...gate.warnings.map((d) => `warning ${describeDiagnostics([d])}`),
        ...gate.held.map((file) => `held ${file.path}: ${describeDiagnostics(file.diagnostics)}`),
        ...copyProblems(gate.files, saved),
      ],
      schemaFixes: gate.schemaFixes,
      held: gate.held,
      warnings: gate.warnings,
      draft: gate.draft,
    };
  } catch (error) {
    if (error instanceof EditError) {
      return refused(error, next, fixed);
    }
    throw error;
  }
}

/**
 * K3: a code save (`source: 'MIGRATION'`, as Make it real saves), through the same gate with nothing forgiven: no
 * autofix, no held files, a build problem refuses the whole save.
 */
export async function gateCodeWrite(
  current: ReadonlyMap<string, string>,
  edits: FileEdit[],
): Promise<GateResult> {
  const next = new Map(current);
  try {
    for (const edit of edits) {
      applyEdit(next, edit);
    }
    syncScaffold(next);
    applySampleSchema(next);
    const gate = await runSaveGate({
      builder,
      current,
      next,
      forgiving: false,
      allowedImageHosts: [...IMAGE_HOSTS, 'assets.orngpages.test'],
    });
    if (!gate.ok) {
      throw new EditError(
        'BUILD_FAILED',
        `The change was not saved because the site would break:\n${describeDiagnostics(gate.diagnostics)}`,
        '',
        gate.diagnostics,
      );
    }
    return {
      ok: true,
      message: 'saved',
      hint: '',
      diagnostics: [],
      files: gate.files,
      fixed: [],
      notes: gate.warnings.map((d) => `warning ${describeDiagnostics([d])}`),
      schemaFixes: gate.schemaFixes,
      held: gate.held,
      warnings: gate.warnings,
      draft: gate.draft,
    };
  } catch (error) {
    if (error instanceof EditError) {
      return refused(error, next, []);
    }
    throw error;
  }
}

/** `write_files`: every file formatted, then written. */
export async function writeFiles(
  files: Iterable<[string, string]> | { path: string; content: string }[],
): Promise<FileEdit[]> {
  const entries = Array.isArray(files)
    ? (files as unknown[]).map((entry) =>
        Array.isArray(entry)
          ? (entry as [string, string])
          : ([(entry as { path: string }).path, (entry as { content: string }).content] as [
              string,
              string,
            ]),
      )
    : [...files];
  return Promise.all(
    entries.map(async ([path, content]) => ({
      kind: 'write' as const,
      path,
      content: await formatCode(content, path),
    })),
  );
}

let starter: Promise<Map<string, string>> | undefined;

/** The project as a first build finds it: the starter turned into code, then the app look placed on top. */
export async function baseProject(packId: string, type = 'App'): Promise<Map<string, string>> {
  starter ??= sectionsToCode(
    {
      theme: THEME_PRESETS[0]!.theme,
      siteSettings: FIXTURE_SETTINGS,
      seo: {},
      sections: DEMO_PAGE_SECTIONS,
      assets: FIXTURE_ASSETS,
    },
    2026,
  ).then((files) => new Map(Object.entries(files)));
  const pack = DESIGN_PACKS.find((candidate) => candidate.id === packId);
  if (!pack) {
    throw new Error(`No design pack ${packId}`);
  }
  const files = new Map(await starter);
  for (const [path, content] of renderPack(pack, { type, photos: [] })) {
    files.set(path, content);
  }
  syncScaffold(files);
  return files;
}

/** K2: the project as a sample-mode app's first build finds it: the app look, and `app/data.json` set to sample by the
 * runner before the build. */
export async function sampleBaseProject(
  packId: string,
  type = 'App',
): Promise<Map<string, string>> {
  const files = await baseProject(packId, type);
  files.set(APP_DATA_PATH, SAMPLE_DATA_FILE);
  return files;
}

/** Every file under a fixture folder, by its project path. */
export function readTree(folder: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).toSorted()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else {
        files.set(relative(folder, full), readFileSync(full, 'utf8'));
      }
    }
  };
  walk(folder);
  return files;
}

/** A shallow copy of a fixture's files, for a mistake to change. */
export function cloneFiles(files: ReadonlyMap<string, string>): Map<string, string> {
  return new Map(files);
}

/** Replace text in one file; throws when it isn't there (a corpus entry that no longer applies must say so). */
export function patch(
  files: Map<string, string>,
  path: string,
  find: string | RegExp,
  replace: string,
): void {
  const source = files.get(path);
  if (source === undefined) {
    throw new Error(`Fixture has no ${path}`);
  }
  const next = source.replace(find, replace);
  if (next === source) {
    throw new Error(`${path} has no ${String(find)}`);
  }
  files.set(path, next);
}

export type JsonObject = Record<string, unknown>;

/** Change a JSON file in place. */
export function patchJson(
  files: Map<string, string>,
  path: string,
  change: (value: JsonObject) => void,
): void {
  const value = JSON.parse(files.get(path) ?? '{}') as JsonObject;
  change(value);
  files.set(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function schemaOf(files: ReadonlyMap<string, string>): {
  collections: Record<
    string,
    {
      kind?: string;
      fields: Record<string, JsonObject>;
      rules?: Record<string, string>;
    } & JsonObject
  >;
} {
  return JSON.parse(files.get('app/schema.json') ?? '{"collections":{}}') as ReturnType<
    typeof schemaOf
  >;
}
