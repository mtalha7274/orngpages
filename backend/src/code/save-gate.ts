import { type CodeDiagnostic, isCodeFilePath, SITE_MANIFEST_PATH } from '@repo/shared';
import { APP_SCHEMA_PATH } from '@repo/shared/app';
import { followWrites, writeRefusals } from './app-values';
import { buildFixHints } from './build-hints';
import type { SiteBuild } from './build/site-build.service';
import { foreignImageProblems } from './foreign-images';
import { stubFileProblems } from './stub-files';
import { kitUsageHints } from './kit-reference';
import { syncScaffold } from './scaffold';
import { followSchema, type SchemaFix } from './schema-follow';

/**
 * BUILD-REVIEW J2, save what builds. The pure part of the build gate (`CodeStoreService.applyEdits` runs it after the
 * edit is applied, autofixed and syntax-repaired; the J12 replay set calls it directly):
 *
 * 1. Only what stops the site running refuses a write: syntax, unknown imports or names, a bundle that fails, a page
 *    that crashes, and the safety rules (agent-rules.ts, checked by the bundler). Type mismatches are `warnings`.
 * 2. A model's write (`forgiving`): a page that uses a field its collection lacks is renamed to the field it meant, or
 *    the field is added to `app/schema.json` (schema-follow.ts), and the site is built again once.
 * 3. A model's write that still fails because of some of its own files saves the rest when the site builds without
 *    them (each back to its saved version, a new page off `site.json`, a new record page off `app/schema.json`).
 *    Those files come back as a draft, each with the instruction a refusal would have given (`hints`).
 * 4. A model's write whose page sends a save the API will certainly refuse (app-values.ts `followWrites`) holds that
 *    page with one instruction, after any mechanical fix to a field the write itself defined.
 * 5. A held `app/schema.json` holds what depends on it (the write's other `app/*.json` files and the pages that use
 *    a collection or action it changed), so no screen is saved reading collections or fields that don't exist.
 */

export interface SaveGateInput {
  builder: { build(files: ReadonlyMap<string, string>): Promise<SiteBuild> };
  /** The saved project. */
  current: ReadonlyMap<string, string>;
  /** The project with the write applied (autofixed and syntax-repaired for a model's write). */
  next: ReadonlyMap<string, string>;
  /** Files of the write that still don't parse (syntax-check.ts). */
  syntaxProblems?: readonly CodeDiagnostic[];
  /** A model's write: follow the schema and save what builds. Off, the gate is all or nothing (owners, whole-site
   * writes). */
  forgiving: boolean;
  isLocked?: (path: string) => boolean;
  /** A model's write: the hosts published sites load images from. New images on any other host hold their file. */
  allowedImageHosts?: readonly string[];
}

/** A file of the write held back: not saved, kept as a draft with the problems that stopped it. */
export interface HeldFile {
  path: string;
  diagnostics: CodeDiagnostic[];
  /** How to fix it: what `buildFixHints` and `kitUsageHints` would have said in a refusal. */
  hints?: string[];
  /** Held only because this file (`app/schema.json`) was: saved with it once it's fixed. */
  waitsFor?: string;
}

export type SaveGateResult =
  | {
      ok: true;
      /** What to save. */
      files: Map<string, string>;
      build: SiteBuild;
      /** Fields renamed in pages or added to the schema (J2). */
      schemaFixes: SchemaFix[];
      /** Files of the write that weren't saved. */
      held: HeldFile[];
      /** The held files as the write meant them (and `site.json`, when a held page came off it): the next draft. */
      draft: { path: string; content: string }[];
      /** Type mismatches left in the saved files: the finish pass's to fix. */
      warnings: CodeDiagnostic[];
      /** New files whose names can never be saved (`PLACEHOLDER-MARKER`): left out, never held as a draft. */
      dropped: string[];
    }
  | {
      ok: false;
      /** `syntax`: refused before the build, as before J2. */
      stage: 'syntax' | 'build';
      diagnostics: CodeDiagnostic[];
    };

/** Builds a partial save may take after the full one: each round holds back the files that failed the last. */
const MAX_HOLD_ROUNDS = 2;

function changedPaths(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
): Set<string> {
  const changed = new Set<string>();
  for (const [path, content] of files) {
    if (current.get(path) !== content) {
      changed.add(path);
    }
  }
  for (const path of current.keys()) {
    if (!files.has(path)) {
      changed.add(path);
    }
  }
  return changed;
}

/** The write's own files the problems are in, or null when any problem is elsewhere (or nowhere in particular). */
function failingFiles(
  diagnostics: readonly CodeDiagnostic[],
  changed: ReadonlySet<string>,
  files: ReadonlyMap<string, string>,
): Map<string, CodeDiagnostic[]> | null {
  const byFile = new Map<string, CodeDiagnostic[]>();
  for (const diagnostic of diagnostics) {
    const path = diagnostic.file?.replace(/^\//, '');
    if (!path || !changed.has(path) || !files.has(path)) {
      return null;
    }
    byFile.set(path, [...(byFile.get(path) ?? []), diagnostic]);
  }
  return byFile.size > 0 ? byFile : null;
}

function sameJson(text: string, value: unknown): boolean {
  try {
    return JSON.stringify(JSON.parse(text)) === JSON.stringify(value);
  } catch {
    return false;
  }
}

/** `files` with `paths` back as saved (a new file left out, a new page also off `site.json`, a new record page off
 * `app/schema.json`), or null when that would change a locked file. `draft` gets each held file's content as the write meant it, first time only. */
function holdBack(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
  paths: Iterable<string>,
  draft: Map<string, string>,
  isLocked: (path: string) => boolean,
): Map<string, string> | null {
  const next = new Map(files);
  const dropped: string[] = [];
  for (const path of paths) {
    const meant = files.get(path);
    if (meant !== undefined && !draft.has(path)) {
      draft.set(path, meant);
    }
    const saved = current.get(path);
    if (saved === undefined) {
      next.delete(path);
      dropped.push(path);
    } else {
      next.set(path, saved);
    }
  }
  if (dropped.length > 0) {
    const manifest = next.get(SITE_MANIFEST_PATH);
    try {
      const parsed = JSON.parse(manifest ?? '') as { pages?: { file?: string }[] };
      const pages = parsed.pages ?? [];
      const kept = pages.filter((page) => !page.file || !dropped.includes(page.file));
      if (kept.length < pages.length) {
        if (isLocked(SITE_MANIFEST_PATH) || kept.length === 0) {
          return null;
        }
        if (!draft.has(SITE_MANIFEST_PATH)) {
          draft.set(SITE_MANIFEST_PATH, files.get(SITE_MANIFEST_PATH)!);
        }
        const trimmed = { ...parsed, pages: kept };
        const saved = current.get(SITE_MANIFEST_PATH);
        // Back to exactly what's saved, when that's all the write changed in it: no reformatted no-op.
        next.set(
          SITE_MANIFEST_PATH,
          saved !== undefined && sameJson(saved, trimmed)
            ? saved
            : `${JSON.stringify(trimmed, null, 2)}\n`,
        );
      }
    } catch {
      // A site.json that doesn't parse fails the build on its own.
    }
    // A record page held back takes its `pages` entry off the schema, not the whole schema with it.
    const schemaText = next.get(APP_SCHEMA_PATH);
    const schema = parseJson(schemaText) as {
      collections?: Record<string, { pages?: { file?: string } }>;
    } | null;
    const recordPages = Object.values(schema?.collections ?? {}).filter(
      (collection) => collection?.pages?.file && dropped.includes(collection.pages.file),
    );
    if (schema && recordPages.length > 0) {
      if (isLocked(APP_SCHEMA_PATH)) {
        return null;
      }
      if (!draft.has(APP_SCHEMA_PATH)) {
        draft.set(APP_SCHEMA_PATH, files.get(APP_SCHEMA_PATH)!);
      }
      for (const collection of recordPages) {
        delete collection.pages;
      }
      const saved = current.get(APP_SCHEMA_PATH);
      next.set(
        APP_SCHEMA_PATH,
        saved !== undefined && sameJson(saved, schema)
          ? saved
          : `${JSON.stringify(schema, null, 2)}\n`,
      );
    }
  }
  syncScaffold(next);
  return next;
}

function parseJson(text: string | undefined): unknown {
  try {
    return text === undefined ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** The kit's data hooks: a page that calls one reads or writes collections. */
const DATA_HOOK_RE = /\buse(?:Records|Record|Query|LiveQuery|Mutation|Related|Action|Upload)\s*\(/;

/**
 * What a held `app/schema.json` takes with it: the write's other `app/` files (the data contract is saved as one) and
 * the changed code files that use a collection whose fields or pages it changed, or an action the write changed (by
 * name, as a quoted string), plus those collections' record pages. When the schema doesn't parse, every changed file
 * that calls a data hook.
 */
function schemaDependents(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
  changed: ReadonlySet<string>,
): string[] {
  type Schema = { collections?: Record<string, { fields?: unknown; pages?: { file?: string } }> };
  const meant = parseJson(files.get(APP_SCHEMA_PATH)) as Schema | null;
  const saved = parseJson(current.get(APP_SCHEMA_PATH)) as Schema | null;
  const names = new Set<string>();
  const recordFiles = new Set<string>();
  for (const [name, collection] of Object.entries(meant?.collections ?? {})) {
    const before = saved?.collections?.[name];
    if (
      JSON.stringify([collection?.fields, collection?.pages]) !==
      JSON.stringify([before?.fields, before?.pages])
    ) {
      names.add(name);
      if (collection?.pages?.file) {
        recordFiles.add(collection.pages.file);
      }
    }
  }
  type Actions = { actions?: Record<string, unknown> };
  const meantActions = parseJson(files.get('app/actions.json')) as Actions | null;
  const savedActions = parseJson(current.get('app/actions.json')) as Actions | null;
  for (const [name, action] of Object.entries(meantActions?.actions ?? {})) {
    if (JSON.stringify(action) !== JSON.stringify(savedActions?.actions?.[name])) {
      names.add(name);
    }
  }
  const quoted = [...names].map((name) => new RegExp(`['"\`]${name}['"\`]`));
  return [...changed].filter((path) => {
    if (path === APP_SCHEMA_PATH || !files.has(path)) {
      return false;
    }
    if (path.startsWith('app/')) {
      return true;
    }
    if (!/\.tsx?$/.test(path)) {
      return false;
    }
    const source = files.get(path)!;
    return meant
      ? recordFiles.has(path) || quoted.some((pattern) => pattern.test(source))
      : DATA_HOOK_RE.test(source);
  });
}

/** `failing` plus, when it holds the schema, what depends on it (each marked as waiting for the schema). */
function withDependents(
  failing: Map<string, CodeDiagnostic[]>,
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
  waiting: Set<string>,
): Map<string, CodeDiagnostic[]> {
  if (!failing.has(APP_SCHEMA_PATH)) {
    return failing;
  }
  const all = new Map(failing);
  for (const path of schemaDependents(current, files, changedPaths(current, files))) {
    if (!all.has(path)) {
      all.set(path, [
        { file: path, line: null, column: null, message: `waits for ${APP_SCHEMA_PATH}` },
      ]);
      waiting.add(path);
    }
  }
  return all;
}

const describe = (diagnostics: readonly CodeDiagnostic[]) =>
  diagnostics
    .map((d) => `${d.file ?? 'site'}${d.line ? `:${d.line}` : ''}: ${d.message}`)
    .join('\n');

export async function runSaveGate(input: SaveGateInput): Promise<SaveGateResult> {
  const { builder, current, forgiving } = input;
  const isLocked = input.isLocked ?? (() => false);
  const draft = new Map<string, string>();
  const held = new Map<string, CodeDiagnostic[]>();
  const waiting = new Set<string>();
  let files = new Map(input.next);
  // A new file whose name can never be saved (no folder, no extension: a model's stray marker) is left out of a
  // model's write. Held as a draft it could never save or be deleted, and the run would chase it.
  const dropped = forgiving
    ? [...files.keys()].filter((path) => !current.has(path) && !isCodeFilePath(path))
    : [];
  for (const path of dropped) {
    files.delete(path);
  }
  if (dropped.length > 0 && changedPaths(current, files).size === 0) {
    return {
      ok: false,
      stage: 'build',
      diagnostics: dropped.map((path) => ({
        file: path,
        line: null,
        column: null,
        message:
          'Not a file name the site can save: files live under src/ as .tsx, .ts, .css or .json. Nothing was saved.',
      })),
    };
  }
  const syntaxProblems = (input.syntaxProblems ?? []).filter(
    (problem) => !problem.file || !dropped.includes(problem.file),
  );
  // Problems found before the build that hold a model's file the way a syntax error does.
  const imageProblems = [
    ...(forgiving && input.allowedImageHosts
      ? foreignImageProblems(current, files, input.allowedImageHosts)
      : []),
    // A screen written as its import lines only (a model's stub), named on the file itself.
    ...(forgiving ? stubFileProblems(current, files) : []),
  ];
  const early = [...syntaxProblems, ...imageProblems];

  if (early.length > 0) {
    const found = forgiving ? failingFiles(early, changedPaths(current, files), files) : null;
    const failing = found ? withDependents(found, current, files, waiting) : null;
    const trial = failing ? holdBack(current, files, failing.keys(), draft, isLocked) : null;
    if (!failing || !trial || changedPaths(current, trial).size === 0) {
      return syntaxProblems.length > 0
        ? { ok: false, stage: 'syntax', diagnostics: syntaxProblems }
        : { ok: false, stage: 'build', diagnostics: imageProblems };
    }
    for (const [path, diagnostics] of failing) {
      held.set(path, diagnostics);
    }
    files = trial;
  }

  let build = await builder.build(files);
  let schemaFixes: SchemaFix[] = [];
  if (forgiving) {
    const followed = await followSchema(
      current,
      files,
      [...build.warnings, ...build.diagnostics],
      isLocked,
    );
    if (followed.fixes.length > 0) {
      files = followed.files;
      schemaFixes = followed.fixes;
      build = await builder.build(files);
    }
  }

  // WRITE CHECK: a field this write defined is changed to take what a page saves in it (app-values.ts).
  let writeProblems: CodeDiagnostic[] = [];
  if (forgiving) {
    const writes = await followWrites(current, files, isLocked);
    if (writes.fixes.length > 0) {
      files = writes.files;
      schemaFixes = [...schemaFixes, ...writes.fixes];
      build = await builder.build(files);
    }
    writeProblems = writes.problems;
  }

  const refused = build.diagnostics;
  const rounds = forgiving ? MAX_HOLD_ROUNDS : 0;
  for (let round = 0; !build.ok && round < rounds; round += 1) {
    const found = failingFiles(build.diagnostics, changedPaths(current, files), files);
    const failing = found ? withDependents(found, current, files, waiting) : null;
    const trial = failing ? holdBack(current, files, failing.keys(), draft, isLocked) : null;
    if (!failing || !trial || changedPaths(current, trial).size === 0) {
      break;
    }
    // eslint-disable-next-line no-await-in-loop -- each round depends on the last build
    const trialBuild = await builder.build(trial);
    for (const [path, diagnostics] of failing) {
      held.set(path, diagnostics);
    }
    files = trial;
    build = trialBuild;
  }

  if (!build.ok) {
    // The write's own errors (before anything was held back) are what the model fixes; a syntax error held back
    // first is reported as before, since the rest couldn't build without that file.
    return syntaxProblems.length > 0
      ? { ok: false, stage: 'syntax', diagnostics: syntaxProblems }
      : {
          ok: false,
          stage: 'build',
          diagnostics: [...imageProblems, ...refused, ...writeProblems],
        };
  }

  // WRITE CHECK: a save in what's about to be saved that the API would refuse every time (a collection or action that
  // doesn't exist, a link fed an account id, a required field never sent…) holds its page with one instruction.
  const refusals = forgiving ? writeRefusals(current, files) : [];
  if (refusals.length > 0) {
    const found = failingFiles(refusals, changedPaths(current, files), files);
    const failing = found ? withDependents(found, current, files, waiting) : null;
    const trial = failing ? holdBack(current, files, failing.keys(), draft, isLocked) : null;
    if (!failing || !trial || changedPaths(current, trial).size === 0) {
      return { ok: false, stage: 'build', diagnostics: refusals };
    }
    const trialBuild = await builder.build(trial);
    if (!trialBuild.ok) {
      return { ok: false, stage: 'build', diagnostics: [...refusals, ...trialBuild.diagnostics] };
    }
    for (const [path, diagnostics] of failing) {
      held.set(path, diagnostics);
    }
    files = trial;
    build = trialBuild;
  }
  // Schema fixes are reported even in a held file: the draft carries them, so the model's next edit sees them there.
  return {
    ok: true,
    files,
    build,
    schemaFixes,
    held: [...held].map(([path, diagnostics]) => {
      if (waiting.has(path)) {
        return { path, diagnostics, waitsFor: APP_SCHEMA_PATH };
      }
      // The instruction a refusal would have carried (the import line, the content-collection rule…).
      const described = describe(diagnostics);
      const hints = [...kitUsageHints(described), ...buildFixHints(described, input.next)];
      const file: HeldFile = { path, diagnostics };
      if (hints.length > 0) {
        file.hints = hints;
      }
      return file;
    }),
    draft: [...draft].map(([path, content]) => ({ path, content })),
    warnings: build.warnings,
    dropped,
  };
}
