import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, readTree } from './harness';

/**
 * J12: the 12-app set (docs/reports/build-review/03-platform.md section 6). Each fixture under
 * `test/fixtures/app-set/apps/<id>/` is what a model would send in a first build's one `write_files`: site.json, the
 * app files, the screens, and `app/seed.json` (the sample data format of 03-platform 5.3, which J4 loads; until then
 * the suite only checks that it matches the schema).
 */
export interface AppFixture {
  id: string;
  /** The owner's prompt this build answers. */
  prompt: string;
  /** The app look the first build started from (`DESIGN_PACKS`). */
  pack: string;
  /** What the look's `{{type}}` reads. */
  type: string;
  /** What it stresses (03-platform section 6). */
  stresses: string;
}

export const APPS: readonly AppFixture[] = [
  {
    id: 'dating',
    prompt: 'Create me a dating app where people swipe, match and chat.',
    pack: 'bright-social',
    type: 'Dating',
    stresses: 'multi-user seed, $me, participants rule, live chat, photos, an action that matches',
  },
  {
    id: 'habits',
    prompt: 'A habit tracker where I tick off habits every day and see my streaks.',
    pack: 'sunny-pop',
    type: 'Habits',
    stresses: 'per-member data, dates, computed streaks, own rule',
  },
  {
    id: 'kanban',
    prompt: 'A kanban board for my team: columns, cards, move cards along.',
    pack: 'ops-console',
    type: 'Board',
    stresses: 'ordering, moving, relations (column/card), shared team rule, staff role',
  },
  {
    id: 'recipes',
    prompt: 'A recipe box with photos and tags that anyone can browse.',
    pack: 'soft-neutral',
    type: 'Recipes',
    stresses: 'json lists, images, search, public content, a record page',
  },
  {
    id: 'quiz',
    prompt: 'A quiz for my students, with scores at the end.',
    pack: 'sunny-pop',
    type: 'Quiz',
    stresses: 'questions as content, attempts as user data, scoring in the page',
  },
  {
    id: 'barber',
    prompt: 'Booking for my barber shop: pick a barber, a day and a time.',
    pack: 'brand-bold',
    type: 'Barber',
    stresses: 'slots, no double booking (unique), date and time fields, staff role',
  },
  {
    id: 'inventory',
    prompt: 'Inventory for my warehouse with low-stock alerts.',
    pack: 'ops-console',
    type: 'Inventory',
    stresses: 'numbers, low-stock filter, DataTable, StatTiles, staff only',
  },
  {
    id: 'chatroom',
    prompt: 'A public chat room anyone can read; members post.',
    pack: 'calm-dark',
    type: 'Chat',
    stresses: 'one shared live collection, time order, guest read',
  },
  {
    id: 'fitness',
    prompt: 'A fitness log with my workouts and progress over time.',
    pack: 'clean-light',
    type: 'Fitness',
    stresses: 'numbers over time, StatTiles, own rule',
  },
  {
    id: 'marketplace',
    prompt: 'A small marketplace: sellers list items, buyers message them.',
    pack: 'bright-social',
    type: 'Marketplace',
    stresses: 'two sides, listings with photos, conversations between two people',
  },
  {
    id: 'potluck',
    prompt: 'A potluck sign-up sheet, no accounts needed.',
    pack: 'crisp-mono',
    type: 'Potluck',
    stresses: 'guest writes, public list, no accounts',
  },
  {
    id: 'cats',
    prompt: 'An app where my cats rate my outfits.',
    pack: 'sunny-pop',
    type: 'Outfits',
    stresses: 'no module fits: the generic path',
  },
];

export function appFiles(app: AppFixture): Map<string, string> {
  return readTree(join(FIXTURES, 'apps', app.id));
}

/** K1: files a sample-mode first build never writes (code works out the schema; sign-in and access come with K3). */
export const BACKEND_FILES = [
  'app/schema.json',
  'app/auth.json',
  'app/actions.json',
  'app/settings.json',
];

/**
 * BUILDER-ENHANCEMENTS K5: the same app as a sample-mode first build writes it: its pages and `app/seed.json` only,
 * with the screens that called an action doing that logic themselves (`fixtures/app-set/sample/<id>`, which
 * replace the app's files of the same path).
 */
export function sampleAppFiles(app: AppFixture): Map<string, string> {
  const files = appFiles(app);
  for (const path of BACKEND_FILES) {
    files.delete(path);
  }
  const overrides = join(FIXTURES, 'sample', app.id);
  if (existsSync(overrides)) {
    for (const [path, content] of readTree(overrides)) {
      files.set(path, content);
    }
  }
  return files;
}
