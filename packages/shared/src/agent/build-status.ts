import { z } from 'zod';

/**
 * BUILDER-ENHANCEMENTS J9: where a build really is, written by code from the run (never the model's words, never a
 * guess). The chat's live line and the preview's building canvas both read it.
 *
 * - `plan`: the planner is writing the plan.
 * - `write`: the model is writing the files.
 * - `fix`: a write was refused by the build check; the model is fixing it (`attempt` is the try now running).
 * - `saved`: a write saved.
 * - `data`: code is adding sample records (`samples`: "products", "people").
 * - `check`: the pages are opened in a browser and checked.
 * - `finish`: the finishing pass fixes what the checks found.
 */
export const BuildPhaseSchema = z.enum([
  'plan',
  'write',
  'fix',
  'saved',
  'data',
  'check',
  'finish',
]);
export type BuildPhase = z.infer<typeof BuildPhaseSchema>;

export const BuildKindSchema = z.enum(['site', 'store', 'app']);
export type BuildKind = z.infer<typeof BuildKindSchema>;

export const BuildStatusDataSchema = z.object({
  phase: BuildPhaseSchema,
  kind: BuildKindSchema,
  /** The project's first build (the preview shows the building canvas). */
  firstBuild: z.boolean(),
  /** The write attempt running now (2 on the first retry). */
  attempt: z.number().int().min(1).optional(),
  /** How many write attempts this run has, when known. */
  maxAttempts: z.number().int().min(1).optional(),
  /** How many problems the build check found in the refused write, when known. */
  problems: z.number().int().min(0).optional(),
  /** What the sample records are, in the owner's words ("products", "people"). */
  samples: z.string().max(40).optional(),
  /** When the run started, for the elapsed time. */
  startedAt: z.iso.datetime({ offset: true }).optional(),
});
export type BuildStatusData = z.infer<typeof BuildStatusDataSchema>;

const NOUN: Record<BuildKind, string> = { site: 'site', store: 'store', app: 'app' };

function problemsText(problems: number | undefined): string {
  if (problems === undefined || problems === 0) {
    return 'a few problems';
  }
  return problems === 1 ? '1 problem' : `${problems} problems`;
}

function tryText(status: BuildStatusData): string {
  if (!status.attempt) {
    return '';
  }
  return status.maxAttempts && status.maxAttempts >= status.attempt
    ? `, try ${status.attempt} of ${status.maxAttempts}`
    : `, try ${status.attempt}`;
}

/** The owner's words for a phase: plain, short, no tool names. */
export function buildStatusLine(status: BuildStatusData): string {
  const noun = NOUN[status.kind];
  switch (status.phase) {
    case 'plan':
      return `Planning your ${noun}`;
    case 'write':
      return status.firstBuild ? `Writing your ${noun}` : 'Making the change';
    case 'fix': {
      const what = status.firstBuild ? 'The first draft' : 'That change';
      const fixing = status.problems === 1 ? 'Fixing it' : 'Fixing them';
      return `${what} had ${problemsText(status.problems)}. ${fixing}${tryText(status)}`;
    }
    case 'saved':
      return status.firstBuild ? `Saved your ${noun}` : 'Saved the change';
    case 'data':
      return `Adding sample ${status.samples ?? 'data'}`;
    case 'check':
      return 'Checking it in a browser';
    case 'finish':
      return 'Adding the finishing touches';
    default:
      return 'Working on it';
  }
}

/** "2 min" once a minute has passed, else null (a short wait needs no clock). */
export function elapsedText(
  startedAt: string | number | null | undefined,
  now: number,
): string | null {
  if (startedAt === null || startedAt === undefined) {
    return null;
  }
  const start = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt);
  if (!Number.isFinite(start)) {
    return null;
  }
  const minutes = Math.floor((now - start) / 60_000);
  return minutes >= 1 ? `${minutes} min` : null;
}
