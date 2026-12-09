import type { CodeDiagnostic, SiteManifest } from '@repo/shared';
import {
  APP_SEED_PATH,
  type AppDefinition,
  type AppRenderData,
  type AppSchema,
  checkSeedRow,
  parseSeed,
  resolveSeed,
  sampleRecord,
  sampleRenderData,
  SEED_ME,
  withPhotos,
} from '@repo/shared/app';
import { seedIds } from '../../apps/seed/seed-ids';
import type { PrerenderAs, PrerenderAsPage } from './prerender';

/**
 * BUILD-REVIEW J6: what the build check renders to see an app's real screens. Each `render: "app"` page renders
 * signed in as the seed's `$me` with the sample rows (`app/seed.json`, else two stand-in rows per collection), and once
 * more with every list empty (a new app's first visitor). A crash on the model's own sample data or on empty lists is
 * a refusal with the page and one instruction; a crash on stand-in rows only a warning (they're ours, not the app's).
 */

/** Where the check's ids come from: not a real project, the same every build (the result is cached by content). */
const CHECK_PROJECT = '00000000-0000-4000-8000-000000000000';
const SAMPLE_PHOTO = 'https://images.pexels.com/photos/1/sample.jpeg';
const NOW = '2026-01-15T10:00:00.000Z';
/** A crash from the shape of the data (a missing value, a list that isn't one), not from the check's sandbox. */
const DATA_CRASH_RE =
  /Cannot read propert|is not a function|is not iterable|undefined is not an object|null is not an object|Cannot convert undefined or null|of undefined|of null/i;

type Row = { id: string } & Record<string, unknown>;

export interface AppDataCheck {
  pages: PrerenderAsPage[];
  /** Signed in with the sample rows. */
  seeded: { as: PrerenderAs; data: AppRenderData };
  /** Signed in with every list empty. */
  empty: { as: PrerenderAs; data: AppRenderData };
  /** The sample rows are ours (no seed rows at all), so a crash on them is only a warning. */
  standIn: boolean;
}

function publicRow(
  schema: AppSchema,
  collection: string,
  id: string,
  data: Record<string, unknown>,
  createdBy: string | null,
): Row {
  const fields = schema.collections[collection]!.fields;
  const row: Row = { id, createdAt: NOW, updatedAt: NOW, createdBy };
  for (const [name, field] of Object.entries(fields)) {
    if (!field.hidden) {
      row[name] = data[name] ?? null;
    }
  }
  return row;
}

/** A route parameter's value: the first row of the collection its name points at (`matchId` → matches). */
function paramValue(name: string, collections: Record<string, Row[]>): string {
  const stem = name.replace(/Id$/, '').toLowerCase();
  const names = Object.keys(collections);
  const pick =
    (stem &&
      names.find(
        (collection) =>
          collection === stem ||
          collection === `${stem}s` ||
          collection === `${stem}es` ||
          collection.startsWith(stem),
      )) ||
    names.find((collection) => (collections[collection]?.length ?? 0) > 0);
  return (pick && collections[pick]?.[0]?.id) || 'sample';
}

/** The check's input for a build, or null when the site has no app pages (or no schema to read). */
export function appDataCheck(
  manifest: SiteManifest,
  app: AppDefinition | null,
  files: ReadonlyMap<string, string>,
): AppDataCheck | null {
  const schema = app?.schema;
  const appPages = manifest.pages.filter((page) => page.render === 'app');
  if (!schema || !app || appPages.length === 0) {
    return null;
  }
  const ids = seedIds(CHECK_PROJECT);
  const me = ids.person(SEED_ME);
  const user = app.auth ? { id: me, email: 'sam@example.com', role: app.auth.defaultRole } : null;
  const resolved = resolveSeed(parseSeed(files.get(APP_SEED_PATH)).seed, schema, ids);
  const rows = withPhotos(resolved.rows, () => SAMPLE_PHOTO);
  const collections: Record<string, Row[]> = {};
  const ignored: string[] = [];
  for (const row of rows) {
    const values = checkSeedRow(schema.collections[row.collection]!, row, ignored);
    if (values) {
      (collections[row.collection] ??= []).push(
        publicRow(schema, row.collection, row.id, values.data, row.createdBy),
      );
    }
  }
  const standIn = Object.keys(collections).length === 0;
  for (const [name, collection] of Object.entries(schema.collections)) {
    if (collections[name]) {
      continue;
    }
    collections[name] = [1, 2].map((n) => {
      const sample = sampleRecord(collection);
      const data = { ...sample.data };
      for (const [field, spec] of Object.entries(collection.fields)) {
        // A free list (interests, tags) is a list in real data far more often than an object.
        if (spec.type === 'json' && !spec.schema) {
          data[field] = [];
        }
      }
      return publicRow(
        schema,
        name,
        ids.row(name, `${name}.stand-in.${n}`),
        data,
        collection.kind === 'user-data' ? me : null,
      );
    });
  }
  const sample = sampleRenderData(schema, app.settings);
  const content = (source: Record<string, Row[]>) =>
    Object.fromEntries(
      Object.entries(schema.collections).map(([name, collection]) => [
        name,
        collection.kind === 'user-data' ? [] : (source[name] ?? []),
      ]),
    );
  const empty = Object.fromEntries(Object.keys(schema.collections).map((name) => [name, []]));
  const pages = appPages.map((page) => {
    const names = [...page.path.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)].map((match) => match[1]!);
    return names.length > 0
      ? {
          path: page.path,
          params: Object.fromEntries(names.map((name) => [name, paramValue(name, collections)])),
        }
      : { path: page.path };
  });
  return {
    pages,
    seeded: {
      as: { user, collections },
      data: { ...sample.data, collections: content(collections) },
    },
    empty: { as: { user, collections: empty }, data: { ...sample.data, collections: empty } },
    standIn,
  };
}

/** A crash of the check's render as one diagnostic on the page's file: an error the write must fix, or a warning. */
export function appDataCrash(
  manifest: SiteManifest,
  path: string | null,
  message: string,
  which: 'seeded' | 'empty',
  standIn: boolean,
): { diagnostic: CodeDiagnostic; fatal: boolean } {
  const page = manifest.pages.find((entry) => entry.path === path);
  const fatal = DATA_CRASH_RE.test(message) && !(which === 'seeded' && standIn);
  const where = path ? `Page ${path}` : 'A page';
  const notFunction = /([\w.$[\]]+)\.(\w+) is not a function/.exec(message);
  const hint = notFunction
    ? `${notFunction[1]} isn't the kind of value the code expects there (a json list is an array, not text; check its type in app/schema.json and app/seed.json) before calling .${notFunction[2]}()`
    : which === 'seeded'
      ? "A field a record doesn't have is null, and a link may point at nothing: guard those values"
      : 'Show an empty state when a list is empty, and never read [0] of one without checking';
  return {
    fatal,
    diagnostic: {
      file: page?.file ?? null,
      line: null,
      column: null,
      message:
        which === 'seeded'
          ? `${where} crashed when a signed-in member opens it with the sample data: ${message}. ${hint}.`
          : `${where} crashed with no records yet (a new app's first visitor): ${message}. ${hint}.`,
    },
  };
}
