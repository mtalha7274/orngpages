import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FileEdit } from '../../src/code/code-store.service';
import { formatCode } from '../../src/code/convert/format';
import { baseProject, FIXTURES, gateWrite, type GateResult } from './harness';

/**
 * J12: real model writes replayed through today's gate. Each file in `test/fixtures/app-set/replays/` holds one dev
 * project's `write_files` and `edit_files` calls in order (inputs as the model sent them, read only from the dev
 * database; only the dating test projects), with what the gate answered then (`before`).
 *
 * The replay starts from today's app look (the pack the project had), keeps a refused write as the run's draft the
 * way `MutatingCodeTool` does (the next write is applied on top of it; carried into the next run too, as J3 carries
 * it), and a partial save's held files become the draft (J2).
 */
export interface RecordedWrite {
  run: number;
  tool: 'write_files' | 'edit_files';
  input: {
    summary?: string;
    files?: { path: string; content: string }[];
    path?: string;
    edits?: {
      path?: string;
      oldText?: string;
      newText: string;
      append?: boolean;
      replaceAll?: boolean;
    }[];
  };
  before: { ok: boolean; code: string | null; message: string };
}

export interface Recording {
  name: string;
  about: string;
  pack: string;
  type: string;
  writes: RecordedWrite[];
}

export function recordings(): Recording[] {
  const folder = join(FIXTURES, 'replays');
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .toSorted()
    .map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as Recording);
}

/** The write's edits as the tools make them, against the files the model saw (saved plus draft). */
async function toEdits(
  write: RecordedWrite,
  files: ReadonlyMap<string, string>,
): Promise<FileEdit[] | string> {
  if (write.tool === 'write_files') {
    return Promise.all(
      (write.input.files ?? []).map(async (file) => ({
        kind: 'write' as const,
        path: file.path,
        content: await formatCode(file.content, file.path),
      })),
    );
  }
  const edits: FileEdit[] = [];
  const appended = new Map<string, string>();
  for (const edit of write.input.edits ?? []) {
    const path =
      edit.path ??
      write.input.path ??
      [...files].find(([, content]) => edit.oldText && content.includes(edit.oldText))?.[0];
    if (!path) {
      return 'An edit has no path, and its oldText is in no file.';
    }
    if (edit.append) {
      const before = (appended.get(path) ?? files.get(path) ?? '').trimEnd();
      const content = `${before}${before ? '\n\n' : ''}${edit.newText.trim()}\n`;
      appended.set(path, content);
      edits.push({ kind: 'write', path, content });
    } else if (!edit.oldText) {
      return `The edit to ${path} has no oldText.`;
    } else if (edit.oldText !== edit.newText) {
      edits.push({
        kind: 'replace',
        path,
        old: edit.oldText,
        new: edit.newText,
        replaceAll: edit.replaceAll,
      });
    }
  }
  return edits;
}

function withDraft(saved: ReadonlyMap<string, string>, draft: FileEdit[]): Map<string, string> {
  const files = new Map(saved);
  for (const edit of draft) {
    if (edit.kind === 'write') files.set(edit.path, edit.content);
    else if (edit.kind === 'replace' && files.get(edit.path)?.includes(edit.old)) {
      files.set(edit.path, files.get(edit.path)!.replace(edit.old, edit.new));
    }
  }
  return files;
}

export interface ReplayStep {
  index: number;
  run: number;
  tool: string;
  summary: string;
  before: RecordedWrite['before'];
  now: { ok: boolean; code?: string; message: string; held: string[]; fixes: string[] };
}

/** Replays one recording; the steps in order, and the files saved at the end. */
export async function replay(
  recording: Recording,
): Promise<{ steps: ReplayStep[]; saved: Map<string, string> }> {
  let saved = await baseProject(recording.pack, recording.type);
  let draft: FileEdit[] = [];
  const steps: ReplayStep[] = [];
  for (const [index, write] of recording.writes.entries()) {
    // eslint-disable-next-line no-await-in-loop -- each write builds on the last
    const edits = await toEdits(write, withDraft(saved, draft));
    let result: GateResult | null = null;
    if (typeof edits !== 'string') {
      // eslint-disable-next-line no-await-in-loop -- each write builds on the last
      result = await gateWrite(saved, [...draft, ...edits]);
    }
    const now = !result
      ? { ok: false, code: 'EDIT_FAILED', message: edits as string, held: [], fixes: [] }
      : {
          ok: result.ok,
          code: result.code,
          message: result.ok ? result.notes.join('\n') : result.message,
          held: result.held.map((file) => file.path),
          fixes: result.schemaFixes.map((fix) =>
            fix.kind === 'renamed'
              ? `${fix.from} -> ${fix.collection}.${fix.field}`
              : `+${fix.collection}.${fix.field}`,
          ),
        };
    if (result?.ok) {
      saved = result.files;
      draft = result.draft.map((file) => ({
        kind: 'write' as const,
        path: file.path,
        content: file.content,
      }));
    } else if (result && result.code === 'BUILD_FAILED' && typeof edits !== 'string') {
      draft = [...draft, ...edits];
    }
    steps.push({
      index: index + 1,
      run: write.run,
      tool: write.tool,
      summary: write.input.summary ?? '',
      before: write.before,
      now,
    });
  }
  return { steps, saved };
}

/** J2: a type mismatch never refuses a write any more (it runs); these lines in a refusal mean the gate was too strict. */
export const TYPE_ONLY =
  /does not exist on type|is not assignable to|Object literal may only specify|Argument of type|has no exported member|Did you mean/;

/** Whether a `write_files` step meets J2 today: saved; or refused or held only for what won't run; and never the
 * screens saved while app/schema.json is held. */
export function judgeStep(step: ReplayStep): { pass: boolean; detail: string } {
  const { now } = step;
  if (now.ok && now.held.includes('app/schema.json')) {
    return {
      pass: false,
      detail:
        `saved with app/schema.json held: ${now.message.split('\n').find((line) => line.startsWith('held app/schema.json')) ?? ''}`.slice(
          0,
          240,
        ),
    };
  }
  if (now.ok || now.code === 'NOTHING_CHANGED') {
    return {
      pass: true,
      detail: now.ok
        ? `saved${now.held.length ? `, held ${now.held.join(', ')}` : ''}${now.fixes.length ? `, schema fixes ${now.fixes.join(', ')}` : ''}`
        : 'nothing changed (a resend)',
    };
  }
  // A refusal is fine when at least one problem won't run (a crash, syntax, banned code); only type lines is too strict.
  const lines = now.message
    .split('\n')
    .slice(1)
    .filter((line) => line.trim() && !line.startsWith('…'));
  const blockers = lines.filter((line) => !TYPE_ONLY.test(line));
  return blockers.length === 0 && lines.length > 0
    ? { pass: false, detail: `refused only for type mismatches: ${lines[0]!.slice(0, 200)}` }
    : { pass: true, detail: `refused, won't run: ${(blockers[0] ?? now.message).slice(0, 200)}` };
}
