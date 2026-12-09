import {
  AppAuthSchema,
  AppSchemaSchema,
  isSampleMode,
  resolveAccess,
  ruleSource,
  runAccessTests,
  checkSeedRow,
  parseSeed,
  pathRefusal,
  resolveSeed,
  withPhotos,
} from '@repo/shared/app';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APPS, appFiles, BACKEND_FILES, sampleAppFiles } from '../../test/app-set/apps';
import { firstBuildWrite, runMistake } from '../../test/app-set/evaluate';
import {
  baseProject,
  gateCodeWrite,
  gateWrite,
  sampleBaseProject,
  writeFiles,
} from '../../test/app-set/harness';
import { MAKE_REAL } from '../../test/app-set/make-real';
import { describeDecisions, makeRealFiles, planMakeReal } from './make-real';
import { KNOWN_FAILURES } from '../../test/app-set/known-failures';
import { MISTAKES } from '../../test/app-set/mistakes';
import { judgeStep, recordings, replay, type ReplayStep } from '../../test/app-set/replay';
import { seedProblems } from '../../test/app-set/seed';

/**
 * BUILDER-ENHANCEMENTS J12 tier 0: the 12-app set, the model's common mistakes and real model writes, through the
 * build gate with no database and no model (about a minute). Run it after every change to the gate, the schema,
 * the kit or the prompts' app reference:
 *
 *   pnpm --filter @repo/backend exec vitest run src/code/app-set.test.ts
 *
 * The summary at the end lists every case. Known failures (test/app-set/known-failures.ts) run as `it.fails`, keyed
 * by the J item expected to fix them: when one starts passing, its `it.fails` goes red; take it off the list.
 */

/** Whether the gate takes app/seed.json in a write yet (J4). */
const SEED_WRITABLE = pathRefusal('app/seed.json') === null;

const rows: { group: string; id: string; pass: boolean; detail: string }[] = [];

/** One case: `it`, or `it.fails` when it's a known failure; its result goes into the summary either way. */
function check(
  group: string,
  id: string,
  run: () => Promise<{ pass: boolean; detail: string }>,
  timeout = 120_000,
) {
  const known = KNOWN_FAILURES[id];
  const title = known
    ? `${id} (known, ${known.item === 'none' ? 'no J item' : known.item}: ${known.why})`
    : id;
  (known ? it.fails : it)(
    title,
    async () => {
      const result = await run();
      rows.push({ group, id, ...result });
      expect(result.detail && result.pass ? 'pass' : result.detail).toBe('pass');
    },
    timeout,
  );
}

describe('J12 the 12-app set (tier 0)', () => {
  describe('apps: a first build as a model writes it', () => {
    for (const app of APPS) {
      check('apps', `app:${app.id}:builds`, async () => {
        const result = await gateWrite(
          await baseProject(app.pack, app.type),
          await writeFiles(firstBuildWrite(app, SEED_WRITABLE)),
        );
        const left = [
          ...(result.ok ? [] : [result.message.split('\n').slice(0, 3).join(' ')]),
          ...result.warnings.map((d) => `warning ${d.file}:${d.line}: ${d.message}`),
          ...result.held.map((file) => `held ${file.path}`),
          ...result.schemaFixes.map((fix) => `schema fix ${fix.collection}.${fix.field}`),
          ...result.notes.filter((note) => !note.startsWith('warning') && !note.startsWith('held')),
        ];
        return { pass: left.length === 0, detail: left[0] ?? `saved clean (${app.pack})` };
      });
      check('apps', `app:${app.id}:seed`, async () => {
        const files = appFiles(app);
        const problems = seedProblems(files.get('app/seed.json')!, files.get('app/schema.json')!);
        const seed = JSON.parse(files.get('app/seed.json')!) as Record<string, unknown[]>;
        const schema = JSON.parse(files.get('app/schema.json')!) as {
          collections: Record<string, unknown>;
        };
        for (const collection of Object.keys(schema.collections)) {
          if (!seed[collection]?.length) problems.push(`no sample ${collection}`);
        }
        const largest = Math.max(...Object.values(seed).map((list) => list.length));
        if (largest < 5) problems.push(`the main list has ${largest} samples (target 5 or more)`);
        return {
          pass: problems.length === 0,
          detail: problems[0] ?? `${Object.values(seed).flat().length} sample rows`,
        };
      });
      check('apps', `app:${app.id}:seed-in-write`, async () => {
        const result = await gateWrite(
          await baseProject(app.pack, app.type),
          await writeFiles(firstBuildWrite(app, true)),
        );
        const saved =
          result.ok &&
          result.files.has('app/seed.json') &&
          !result.held.some((file) => file.path === 'app/seed.json');
        return {
          pass: saved,
          detail: saved
            ? 'app/seed.json saved with the screens'
            : ((result.ok ? result.notes[0] : result.message.split('\n')[0]) ?? 'not saved'),
        };
      });
    }
  });

  // BUILDER-ENHANCEMENTS K1/K5: the same 12 apps as a sample-mode first build writes them, pages and app/seed.json
  // only. Code works out app/schema.json (and the default sign-in) from them; the write saves clean through the gate,
  // and every seed row loads into the schema it got.
  describe('sample mode: a first build with pages and sample data only', () => {
    for (const app of APPS) {
      check('sample', `sample:${app.id}:builds`, async () => {
        const write = sampleAppFiles(app);
        const result = await gateWrite(
          await sampleBaseProject(app.pack, app.type),
          await writeFiles(write),
        );
        const schemaText = result.files.get('app/schema.json');
        const parsed = schemaText ? AppSchemaSchema.safeParse(JSON.parse(schemaText)) : null;
        const left: string[] = [
          ...[...write.keys()]
            .filter((path) => BACKEND_FILES.includes(path))
            .map((path) => `wrote ${path}`),
          ...(result.ok ? [] : [result.message.split('\n').slice(0, 3).join(' ')]),
          ...result.warnings.map((d) => `warning ${d.file}:${d.line}: ${d.message}`),
          ...result.held.map((file) => `held ${file.path}`),
          ...result.notes.filter((note) => !note.startsWith('warning') && !note.startsWith('held')),
        ];
        if (result.ok && !parsed?.success) left.push('no valid app/schema.json was worked out');
        if (parsed?.success) {
          const schema = parsed.data;
          for (const [name, collection] of Object.entries(schema.collections)) {
            if (collection.access !== undefined || Object.keys(collection.rules).length > 0) {
              left.push(`${name} has access rules in sample mode`);
            }
          }
          const visitors = Object.values(schema.collections).some((c) => c.kind === 'user-data');
          const auth = result.files.get('app/auth.json');
          if (visitors && !(auth && AppAuthSchema.safeParse(JSON.parse(auth)).success)) {
            left.push('visitor data without the default sign-in (app/auth.json)');
          }
          // The seed as the loader reads it: every row and value loads into the worked-out schema.
          const seed = parseSeed(result.files.get('app/seed.json'));
          const ids = new Map<string, string>();
          const id = (key: string) => {
            if (!ids.has(key))
              ids.set(key, `00000000-0000-4000-8000-${String(ids.size).padStart(12, '0')}`);
            return ids.get(key)!;
          };
          const resolved = resolveSeed(seed.seed, schema, {
            person: (key) => id(`person:${key}`),
            row: (collection, key) => id(`${collection}:${key}`),
          });
          const problems = [...seed.problems, ...resolved.problems];
          const photo = 'https://images.pexels.com/photos/1/pexels-photo-1.jpeg';
          for (const row of withPhotos(resolved.rows, () => photo)) {
            checkSeedRow(schema.collections[row.collection]!, row, problems);
          }
          left.push(...problems);
          left.push(...resolved.waiting.map((name) => `${name} rows wait for a collection`));
        }
        const fixes = result.schemaFixes.map((fix) => `${fix.kind} ${fix.collection}.${fix.field}`);
        return {
          pass: left.length === 0,
          detail:
            left[0] ??
            `saved clean, ${Object.keys(parsed?.data?.collections ?? {}).length} collections worked out${fixes.length > 0 ? `; followed: ${fixes.join(', ')}` : ''}`,
        };
      });
    }
    it('refuses a model write to app/data.json', async () => {
      const app = APPS[0]!;
      const result = await gateWrite(await sampleBaseProject(app.pack, app.type), [
        { kind: 'write', path: 'app/data.json', content: '{"version":1,"mode":"live"}\n' },
      ]);
      expect(result.ok).toBe(false);
      expect(result.message).toContain('set by the platform');
    });
  });

  // BUILDER-ENHANCEMENTS K3/K5: each sample build made real by code's one save. The schema is valid, its presets pass
  // the access tests, the save goes through the gate in live mode, and who sees what is what the app needs
  // (`test/app-set/make-real.ts`). Apps whose screens decide a write from rows the live rules hide need the one model
  // step; the suite lists them and checks code finds exactly those (the model step itself is never called here).
  describe('make it real: the sample build set up for real people by code', () => {
    for (const app of APPS) {
      check('make-real', `make-real:${app.id}`, async () => {
        const built = await gateWrite(
          await sampleBaseProject(app.pack, app.type),
          await writeFiles(sampleAppFiles(app)),
        );
        if (!built.ok) return { pass: false, detail: `sample build refused: ${built.message}` };
        const plan = planMakeReal(built.files);
        if (!plan.ok) return { pass: false, detail: plan.reason };
        const expected = MAKE_REAL[app.id]!;
        const left: string[] = [];
        const lines = describeDecisions(plan.decisions);
        for (const [collection, access] of Object.entries(expected.access)) {
          const line = lines.find((entry) => entry.startsWith(`${collection}:`));
          if (!line?.startsWith(`${collection}: ${access} (`)) {
            left.push(`${collection} is ${line ?? 'missing'}, expected ${access}`);
          }
        }
        const moved = plan.logic
          .map((problem) => `${problem.file}>${problem.collection}`)
          .toSorted();
        if (JSON.stringify(moved) !== JSON.stringify(expected.modelStep.toSorted())) {
          left.push(
            `model step for [${moved.join(', ')}], expected [${expected.modelStep.join(', ')}]`,
          );
        }
        const failures = runAccessTests(plan.schema).failures;
        left.push(
          ...failures.map((failure) => `access test: ${failure.collection} ${failure.message}`),
        );
        const write = makeRealFiles(built.files, plan);
        if ('error' in write) return { pass: false, detail: write.error };
        const saved = await gateCodeWrite(
          built.files,
          [...write.files].map(([path, content]) => ({ kind: 'write' as const, path, content })),
        );
        if (!saved.ok)
          left.push(`save refused: ${saved.message.split('\n').slice(0, 3).join(' ')}`);
        else if (isSampleMode(saved.files)) left.push('still on sample data after the save');
        const auth = saved.files.get('app/auth.json');
        if (saved.ok && !(auth && AppAuthSchema.safeParse(JSON.parse(auth)).success))
          left.push('no valid sign-in settings');
        return {
          pass: left.length === 0,
          detail:
            left[0] ??
            `${lines.join('; ')}${moved.length > 0 ? `; model step: ${moved.join(', ')}` : '; no model step'}`,
        };
      });
    }
  });

  // K3: the apps that need the model step, with a fake model reply (the actions and screens the full fixtures already
  // have: swipe for dating, book for barber). The action alone adds the records the moved check guards.
  describe('make it real: the model step, with a fake model reply', () => {
    for (const app of APPS.filter((candidate) => MAKE_REAL[candidate.id]!.modelStep.length > 0)) {
      check('make-real', `make-real:${app.id}:moved`, async () => {
        const built = await gateWrite(
          await sampleBaseProject(app.pack, app.type),
          await writeFiles(sampleAppFiles(app)),
        );
        const plan = planMakeReal(built.files);
        if (!plan.ok) return { pass: false, detail: plan.reason };
        const full = appFiles(app);
        const moved = new Map<string, string>([
          ['app/actions.json', full.get('app/actions.json')!],
        ]);
        for (const problem of plan.logic) moved.set(problem.file, full.get(problem.file)!);
        const write = makeRealFiles(built.files, plan, moved);
        if ('error' in write) return { pass: false, detail: write.error };
        const left: string[] = [];
        for (const collection of MAKE_REAL[app.id]!.granted ?? []) {
          const resolved = resolveAccess(write.schema).collections[collection]!;
          if (!resolved.actionAccess?.create?.length)
            left.push(`${collection} has no action grant`);
          if (ruleSource(resolved, 'create', write.schema) !== 'owner')
            left.push(`${collection} can still be added directly`);
        }
        const saved = await gateCodeWrite(
          built.files,
          [...write.files].map(([path, content]) => ({ kind: 'write' as const, path, content })),
        );
        if (!saved.ok)
          left.push(`save refused: ${saved.message.split('\n').slice(0, 3).join(' ')}`);
        return {
          pass: left.length === 0,
          detail: left[0] ?? `granted ${JSON.stringify(write.grants)}`,
        };
      });
    }
  });

  describe('mistakes: fixed by code, saved with a note, or refused once with an instruction that works', () => {
    for (const mistake of MISTAKES) {
      check('mistakes', `mistake:${mistake.id}`, async () => {
        const result = await runMistake(mistake, SEED_WRITABLE);
        return { pass: result.pass, detail: `${result.outcome}: ${result.detail}` };
      });
    }
  });

  describe('replays: real model writes from the dev database', () => {
    for (const recording of recordings()) {
      describe(`replay ${recording.name}`, () => {
        let steps: ReplayStep[] = [];
        beforeAll(async () => {
          steps = (await replay(recording)).steps;
        }, 300_000);
        recording.writes.forEach((write, index) => {
          if (write.tool !== 'write_files') return;
          check('replays', `replay:${recording.name}#${index + 1}`, async () => {
            const step = steps[index]!;
            const judged = judgeStep(step);
            return {
              pass: judged.pass,
              detail: `before ${step.before.ok ? 'saved' : step.before.code}; now ${judged.detail}`,
            };
          });
        });
        it(`${recording.name}: refused writes before and now (report)`, () => {
          const counted = steps.filter((step) => step.tool === 'write_files');
          expect(counted.length).toBeGreaterThan(0);
          rows.push({
            group: 'replay totals',
            id: recording.name,
            pass: true,
            detail: `write_files refused before ${counted.filter((step) => !step.before.ok).length}/${counted.length}, now ${counted.filter((step) => !step.now.ok && step.now.code !== 'NOTHING_CHANGED').length}/${counted.length}; partial saves now ${counted.filter((step) => step.now.held.length > 0).length}; schema fixes now ${counted.reduce((sum, step) => sum + step.now.fixes.length, 0)}`,
          });
        });
      });
    }
  });

  afterAll(() => {
    const lines = ['', 'J12 app set summary (tier 0)', ''];
    for (const group of new Set(rows.map((row) => row.group))) {
      const inGroup = rows
        .filter((row) => row.group === group)
        .toSorted((a, b) => a.id.localeCompare(b.id));
      lines.push(`${group}: ${inGroup.filter((row) => row.pass).length}/${inGroup.length} pass`);
      for (const row of inGroup) {
        const known = KNOWN_FAILURES[row.id];
        const tag = row.pass
          ? known
            ? 'NOW PASSES (take off known-failures)'
            : 'pass'
          : known
            ? `known ${known.item}`
            : 'FAIL';
        lines.push(`  ${tag.padEnd(10)} ${row.id}: ${row.detail}`);
      }
      lines.push('');
    }
    console.log(lines.join('\n'));
  });
});
