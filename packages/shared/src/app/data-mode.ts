import { z } from 'zod';

/**
 * BUILDER-ENHANCEMENTS K2: where an app's data stands. `sample`: the app's first build is screens plus sample data
 * (`app/seed.json`); code works out `app/schema.json` from them (K1), and the PREVIEW runs on the sample data with
 * permissive access, signed in as the demo member. `live`: the app's data, sign-in and access are set up for real
 * (K3, "Make it real"), and the preview follows the same rules as the live site.
 *
 * Kept in `app/data.json` (a file, so Undo moves the mode back with the schema it belongs to). Only code writes it:
 * the runner puts `sample` in place before an app's first build, and K3 sets `live` (or deletes the file) in the same
 * save that writes the real schema. A missing or unreadable file is `live`, so every app built before K2 stays as it
 * was. Sample mode never changes the live environment: the live site reads the schema's own rules (an inferred schema
 * has none, so only the owner can read or write there until K3).
 */

export const APP_DATA_PATH = 'app/data.json';

export const APP_DATA_MODES = ['sample', 'live'] as const;
export type AppDataMode = (typeof APP_DATA_MODES)[number];

export const AppDataSchema = z
  .object({
    version: z.literal(1),
    mode: z.enum(APP_DATA_MODES),
  })
  .strict();
export type AppData = z.infer<typeof AppDataSchema>;

/** The file a sample-mode app starts with. */
export const SAMPLE_DATA_FILE = `${JSON.stringify({ version: 1, mode: 'sample' } satisfies AppData)}\n`;
/** What K3 writes once the app's data is real. */
export const LIVE_DATA_FILE = `${JSON.stringify({ version: 1, mode: 'live' } satisfies AppData)}\n`;

/** The mode `app/data.json` says, from the file's text or a project's files. Anything else is `live`. */
export function dataModeOf(
  source: string | ReadonlyMap<string, string> | undefined | null,
): AppDataMode {
  const text = typeof source === 'string' || !source ? source : source.get(APP_DATA_PATH);
  if (!text) {
    return 'live';
  }
  try {
    const parsed = AppDataSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.mode : 'live';
  } catch {
    return 'live';
  }
}

/** The app runs on sample data (K2). */
export function isSampleMode(source: string | ReadonlyMap<string, string> | undefined | null) {
  return dataModeOf(source) === 'sample';
}

/**
 * K4: an app published while still on sample data is a demo. Its pages carry the sample data (`demo` in the app
 * config): visitors are signed in as the sample person, see the samples, and what they change stays in their own
 * browser (the kit's local mode); nothing is sent to the server.
 */
export interface AppDemoData {
  /** The sample data's `$me`, as the demo signs every visitor in. */
  user: { id: string; email: string; role: string; name?: string } | null;
  /** Every collection's sample records, as the runtime would return them. */
  collections: Record<string, ({ id: string } & Record<string, unknown>)[]>;
}

/** The schema a demo's pages render with: the owner's content readable by anyone, as the sample preview shows it. */
export function demoReadable<
  T extends { collections: Record<string, { rules?: unknown; access?: unknown }> },
>(schema: T): T {
  return {
    ...schema,
    collections: Object.fromEntries(
      Object.entries(schema.collections).map(([name, collection]) => [
        name,
        { ...collection, access: undefined, rules: { list: 'true', view: 'true' } },
      ]),
    ),
  };
}
