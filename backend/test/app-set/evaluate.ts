import { type AppFixture, APPS, appFiles } from './apps';
import { baseProject, gateWrite, type GateResult, writeFiles } from './harness';
import type { Accepted, Mistake } from './mistakes';
import { heldSummary } from '../../src/code/tools/code.tools';

/** What happened to one case. The first three are the good outcomes (`Accepted`). */
export type Outcome =
  | Accepted
  /** Saved with the problem still there and nothing said: the worst case (the owner finds it). */
  | 'silent'
  /** Refused, and the refusal has no instruction the case could follow. */
  | 'refused-no-instruction'
  /** Refused, and the write still failed after following the instruction once. */
  | 'refused-twice';

export interface CaseResult {
  outcome: Outcome;
  pass: boolean;
  /** One line on why (the refusal's first diagnostic, or the problem left after a save). */
  detail: string;
  /** Write attempts this case cost (1 or 2). */
  attempts: number;
}

export function appById(id: string): AppFixture {
  const app = APPS.find((candidate) => candidate.id === id);
  if (!app) {
    throw new Error(`No app ${id}`);
  }
  return app;
}

/** Everything the first-build write sends. `app/seed.json` rides along once the gate accepts it (J4). */
export function firstBuildWrite(app: AppFixture, withSeed: boolean): Map<string, string> {
  const files = appFiles(app);
  if (!withSeed) {
    files.delete('app/seed.json');
  }
  return files;
}

const firstLine = (result: GateResult) =>
  (
    result.message.split('\n').find((line, index) => index > 0 && line.trim()) ?? result.message
  ).slice(0, 220);

/** J2's partial save as the model sees it (`toToolResult`'s `notSaved`): like a refusal of just the held files. */
function heldAsRefusal(result: GateResult): GateResult {
  return {
    ...result,
    ok: false,
    code: 'HELD',
    message: `Saved the rest.\n${heldSummary(result.held)}`,
    hint: '',
  };
}

export async function runMistake(mistake: Mistake, withSeed: boolean): Promise<CaseResult> {
  const app = appById(mistake.app);
  let base = await baseProject(app.pack, app.type);
  const write = firstBuildWrite(app, withSeed);
  if (mistake.later) {
    // A later edit: the first build saves, then the mistake is written over it (unchanged files are no change).
    mistake.later.prepare?.(write);
    const saved = await gateWrite(base, await writeFiles(write));
    if (!saved.ok || saved.held.length > 0) {
      throw new Error(
        `${mistake.id}: the first build before the edit didn't save (${saved.message})`,
      );
    }
    base = saved.files;
  }
  mistake.inject(write);
  const first = await gateWrite(base, await writeFiles(write));
  const judge = (outcome: Outcome, detail: string, attempts: number): CaseResult => ({
    outcome,
    pass: (mistake.accept as readonly string[]).includes(outcome),
    detail,
    attempts,
  });
  // A save that held the mistake's file back is a refusal of that file: the model fixes it from the held errors.
  const refusal = first.ok && first.held.length > 0 ? heldAsRefusal(first) : first;
  if (first.ok && refusal === first) {
    const left = mistake.verify?.(first.files) ?? null;
    if (left === null) {
      if (first.warnings.length > 0) {
        return judge('noted', first.notes[0]!, 1);
      }
      const how = [
        ...first.schemaFixes.map((fix) =>
          fix.note
            ? fix.note
            : fix.kind === 'renamed'
              ? `renamed ${fix.from} to ${fix.collection}.${fix.field}`
              : `added ${fix.collection}.${fix.field} (${fix.type})`,
        ),
        ...(first.fixed.length > 0 ? [`autofix: ${first.fixed.join(', ')}`] : []),
      ];
      return judge('fixed', how.join('; ') || 'saved', 1);
    }
    if (mistake.note && first.notes.some((note) => mistake.note!.test(note))) {
      return judge(
        'noted',
        first.notes.find((note) => mistake.note!.test(note))!,
        1,
      );
    }
    return judge('silent', left, 1);
  }
  if (!mistake.follow?.(write, refusal)) {
    return judge('refused-no-instruction', `${refusal.code}: ${firstLine(refusal)}`, 1);
  }
  const second = await gateWrite(base, await writeFiles(write));
  if (!second.ok) {
    return judge('refused-twice', `${second.code}: ${firstLine(second)}`, 2);
  }
  const left = mistake.verify?.(second.files) ?? null;
  return left === null
    ? judge('refused-once', `${refusal.code}: ${firstLine(refusal)}`, 2)
    : judge('silent', left, 2);
}
