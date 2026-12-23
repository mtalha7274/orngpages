import { z } from 'zod';

/**
 * SHARED-DATA-PLAN: a project can use another project's data (its "data home"): the same records, visitor accounts,
 * files and live updates, under the same rules. These four files describe that data, so a linked project keeps a copy
 * of its home's, kept in step both ways by the code store (SD2). Everything else (pages, AI tasks, keys) stays each
 * site's own.
 */
export const DATA_LINK_PATHS = [
  'app/schema.json',
  'app/auth.json',
  'app/actions.json',
  'app/settings.json',
] as const;
export type DataLinkPath = (typeof DATA_LINK_PATHS)[number];

const DATA_PATHS = new Set<string>(DATA_LINK_PATHS);
export const isDataLinkPath = (path: string): path is DataLinkPath => DATA_PATHS.has(path);

/** At most this many projects use one home's data. */
export const MAX_LINKED_PROJECTS = 5;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function parse(text: string | undefined | null): Json | undefined {
  if (text === undefined || text === null) return undefined;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown): value is Record<string, Json> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The home's schema as a linked project holds it: record pages (`/shop/:slug`) are the home's own files, so they're
 * left out. Anything that isn't readable JSON is kept as it is (the build check reports it). */
function withoutRecordPages(value: Json | undefined): Json | undefined {
  if (!isObject(value) || !isObject(value.collections)) return value;
  const collections: Record<string, Json> = {};
  for (const [name, collection] of Object.entries(value.collections)) {
    if (isObject(collection) && 'pages' in collection) {
      const { pages: _pages, ...rest } = collection;
      collections[name] = rest;
    } else {
      collections[name] = collection;
    }
  }
  return { ...value, collections };
}

/** Keys in a stable order, so two texts of the same JSON compare equal whatever their formatting. */
function canonical(value: Json | undefined): string {
  const sort = (v: Json): Json =>
    Array.isArray(v)
      ? v.map(sort)
      : isObject(v)
        ? Object.fromEntries(
            Object.keys(v)
              .toSorted()
              .map((key) => [key, sort(v[key]!)]),
          )
        : v;
  return value === undefined ? '' : JSON.stringify(sort(value));
}

/** What a linked project's copy of `path` should say, given the home's text (null: the home has no such file). */
export function linkedCopy(path: DataLinkPath, homeText: string | null): string | null {
  if (homeText === null) return null;
  if (path !== 'app/schema.json') return homeText;
  const value = parse(homeText);
  if (value === undefined) return homeText;
  return `${JSON.stringify(withoutRecordPages(value), null, 2)}\n`;
}

/**
 * Whether a linked project's text for `path` says the same as its home's (formatting aside; the schema without record
 * pages). Unreadable JSON compares by text.
 */
export function sameData(
  path: DataLinkPath,
  linkedText: string | null,
  homeText: string | null,
): boolean {
  if (linkedText === null || homeText === null) return linkedText === homeText;
  const linked = parse(linkedText);
  const home = parse(homeText);
  if (linked === undefined || home === undefined) return linkedText === homeText;
  return path === 'app/schema.json'
    ? canonical(withoutRecordPages(linked)) === canonical(withoutRecordPages(home))
    : canonical(linked) === canonical(home);
}

/**
 * The home's new text for `path` when a linked project changed it (SD0.2): the linked project's text, with the home's
 * record pages put back on the collections that still exist.
 */
export function homeTextFromLinked(
  path: DataLinkPath,
  linkedText: string,
  homeText: string | null,
): string {
  if (path !== 'app/schema.json') return linkedText;
  const linked = parse(linkedText);
  const home = parse(homeText);
  if (!isObject(linked) || !isObject(linked.collections)) return linkedText;
  const homeCollections = isObject(home) && isObject(home.collections) ? home.collections : {};
  const collections: Record<string, Json> = {};
  for (const [name, collection] of Object.entries(linked.collections)) {
    const before = homeCollections[name];
    collections[name] =
      isObject(collection) && isObject(before) && before.pages !== undefined
        ? { ...collection, pages: before.pages }
        : collection;
  }
  return `${JSON.stringify({ ...linked, collections }, null, 2)}\n`;
}

/** Collections in a linked project's schema that ask for record pages: those belong to the home. */
export function recordPageCollections(schemaText: string | null | undefined): string[] {
  const value = parse(schemaText);
  if (!isObject(value) || !isObject(value.collections)) return [];
  return Object.entries(value.collections)
    .filter(([, collection]) => isObject(collection) && collection.pages !== undefined)
    .map(([name]) => name);
}

/** Lists and roles a published setup has, to check a linked project's pages against its home's live setup (SD5). */
export function dataShape(
  schemaText: string | null | undefined,
  authText: string | null | undefined,
): { collections: string[]; roles: string[] } {
  const schema = parse(schemaText);
  const auth = parse(authText);
  return {
    collections:
      isObject(schema) && isObject(schema.collections) ? Object.keys(schema.collections) : [],
    roles:
      isObject(auth) && Array.isArray(auth.roles)
        ? auth.roles.filter((role): role is string => typeof role === 'string')
        : [],
  };
}

const ProjectRef = z.object({ id: z.uuid(), name: z.string() });
export type ProjectRef = z.infer<typeof ProjectRef>;

/** `GET /projects/:id/data-home`: where this project's data lives, who uses it, and what it could link to. */
export const DataHomeDtoSchema = z.object({
  /** The project whose data this one uses; null when it uses its own. */
  home: ProjectRef.nullable(),
  /** Projects that use this project's data. */
  linked: z.array(ProjectRef),
  /** Projects this one could use the data of now (same account, a data setup, not linked, room left). Empty when this
   * project can't be linked (it's a home, or it has a store). */
  candidates: z.array(ProjectRef),
  /** Why this project can't use another's data right now; null when it can. */
  blocked: z.string().nullable(),
  /** Whether a new link can be made: only with our own database on for the account (the `builtInBackend` feature).
   * Without it two projects connect to one Supabase project instead. Links made before stay. */
  offered: z.boolean(),
});
export type DataHomeDto = z.infer<typeof DataHomeDtoSchema>;

export const SetDataHomeSchema = z.object({ homeId: z.uuid() }).strict();
export type SetDataHome = z.infer<typeof SetDataHomeSchema>;

/** The answer to linking: what changed in the linked project. */
export const DataLinkResultSchema = DataHomeDtoSchema.extend({
  /** The linked project's own setup files that were replaced (kept in its history). */
  replaced: z.array(z.string()),
  /** Records the linked project had of its own: kept, hidden while it uses the home's data. */
  hiddenRecords: z.number().int(),
});
export type DataLinkResult = z.infer<typeof DataLinkResultSchema>;
