import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { backendConfigFile, backendModeOf } from '@repo/shared/backend';
import { beforeAll, describe, expect, it } from 'vitest';
import { sectionsToCode } from '../../../code/convert/sections-to-code';
import { exportTree } from '../../../code/export';
import { syncScaffold } from '../../../code/scaffold';
import { gitBlobSha } from '../push';
import { importIntoProject, readPullTexts, toRepoExport } from './import-tree';
import { planPull, type PullPlan, type RepoEntry, type SideChoice } from './plan-pull';

/**
 * GC11.4: the repo holds the export, not the project's own files. An untouched repo must change nothing at all, byte
 * for byte, and one edited file must bring back exactly that edit.
 */

const PROJECT = '11111111-1111-4111-8111-111111111111';
const ASSETS = 'https://assets.example.com';
const HERO = `${ASSETS}/assets/${PROJECT}/aaaa-1/hero.webp`;
const OTHER_SITE = `${ASSETS}/assets/22222222-2222-4222-8222-222222222222/bbbb/secret.webp`;
const PHOTOS = 'src/sections/Photos.tsx';

type Files = ReadonlyMap<string, string>;
type Changes = Record<string, string | null>;

const load = (files: Files) =>
  exportTree(files, {
    projectId: PROJECT,
    formEndpoint: `https://app.example.com/api/v1/forms/${PROJECT}`,
    assetsBaseUrl: ASSETS,
    kit: { files: { 'orngpages/site-kit/index.js': 'export {};\n' } },
    readAsset: async (key) => Buffer.from(key),
  });

/** What the pull does without a network or a store: `changes` committed on top of the project's last push. */
async function pulled(
  atPush: Files,
  changes: Changes,
  options: { now?: Files; choices?: Record<string, SideChoice> } = {},
): Promise<{ files: Map<string, string>; plan: PullPlan; conflicts: string[]; merged: string[] }> {
  const project = options.now ?? atPush;
  const base = toRepoExport(await load(atPush));
  const blobs = new Map<string, Uint8Array>();
  const theirs = new Map<string, RepoEntry>();
  const put = (path: string, bytes: Uint8Array) => {
    const sha = gitBlobSha(bytes);
    blobs.set(sha, bytes);
    theirs.set(path, { sha, size: bytes.byteLength, mode: '100644' });
  };
  for (const [path, content] of (await load(atPush)).files) put(path, Buffer.from(content));
  for (const [path, content] of Object.entries(changes)) {
    if (content === null) theirs.delete(path);
    else put(path, Buffer.from(content));
  }
  const ours = toRepoExport(await load(project));
  const plan = planPull({
    base: base.shas,
    baseIsCommit: true,
    theirs,
    ours: ours.shas,
    supabase: backendModeOf(project) === 'supabase',
    choices: new Map(Object.entries(options.choices ?? {})),
  });
  const texts = await readPullTexts(plan, ours, async (sha) => blobs.get(sha)!);
  return {
    plan,
    conflicts: texts.conflicts.map((item) => item.path),
    merged: texts.merged.map((item) => item.path),
    files: importIntoProject({ project, ours, texts: texts.texts, images: new Map() }),
  };
}

const exported = async (files: Files, path: string) => String((await load(files)).files.get(path));
/** The files that differ between two projects. */
const differences = (before: Files, after: Files) =>
  [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .toSorted();

const edit = (files: Files, path: string, change: (text: string) => string) =>
  new Map([...files, [path, change(files.get(path)!)]]);

const sites: Record<string, Map<string, string>> = {};

beforeAll(async () => {
  const tailwind = new Map(
    Object.entries(
      await sectionsToCode(
        {
          theme: THEME_PRESETS[0]!.theme,
          siteSettings: FIXTURE_SETTINGS,
          seo: {},
          sections: DEMO_PAGE_SECTIONS,
          assets: FIXTURE_ASSETS,
        },
        2026,
      ),
    ),
  );
  syncScaffold(tailwind);
  tailwind.set('src/components/.gitkeep', '');
  tailwind.set('README.md', '# Notes for my site\n');
  const withFiles = (files: Record<string, string>) =>
    new Map([...tailwind, ...Object.entries(files)]);
  sites.tailwind = tailwind;
  sites.plainCss = withFiles({ 'src/styles.css': '.hero { color: red; }\r\n' });
  sites.images = withFiles({
    [PHOTOS]: `export default function Photos() {\n  return (\n    <div>\n      <img src="${HERO}" alt="" />\n      <img src="${OTHER_SITE}" alt="" />\n    </div>\n  );\n}\n`,
    'src/styles.css': `@import "tailwindcss";\n.a { background: url(${HERO}); }\n`,
  });
  sites.app = withFiles({
    'app/schema.json': '{\n  "collections": []\n}\n',
    'app/data.json': '{ "source": "own" }',
    'app/tests.md': '- opens\n',
  });
  sites.supabase = withFiles({
    'app/backend.json': backendConfigFile(
      'abcdefghijklmnopqrst',
      `sb_publishable_${'x'.repeat(20)}`,
    ),
    'supabase/config.toml': '[functions.hello]\nverify_jwt = true\n',
    'supabase/migrations/20260101000000_notes.sql': 'create table notes ();\n',
    'supabase/functions/hello/index.ts': 'Deno.serve(() => new Response("hi"));\n',
    'src/lib/supabase.ts': 'export {};\n',
  });
}, 60_000);

const KINDS = ['tailwind', 'plainCss', 'images', 'app', 'supabase'];

describe('Export, then import (GC11.4)', () => {
  it.each(KINDS)('an untouched repo changes nothing: %s', async (kind) => {
    const { files, plan } = await pulled(sites[kind]!, {});
    expect(differences(sites[kind]!, files)).toEqual([]);
    expect(plan).toEqual({
      take: [],
      merge: [],
      conflicts: [],
      images: [],
      ignored: [],
      blocked: null,
    });
  });

  it.each(KINDS)('one edited file brings back exactly that edit: %s', async (kind) => {
    const site = sites[kind]!;
    // Every kind of owner file, one at a time.
    const paths = ['src/layout.tsx', 'src/styles.css', 'src/site.json', 'src/theme.json'];
    for (const path of paths) {
      const marker = path.endsWith('.json') ? ' ' : '\n/* edited */\n';
      // eslint-disable-next-line no-await-in-loop -- one after another
      const { files } = await pulled(site, { [path]: `${await exported(site, path)}${marker}` });
      expect(differences(site, files)).toEqual([path]);
      expect(files.get(path)).toBe(`${site.get(path)}${marker}`);
    }
  });

  it('the swapped Tailwind import and the photo addresses come back as they were', async () => {
    const site = sites.images!;
    const css = await exported(site, 'src/styles.css');
    expect(css).toContain('./orngpages/tailwind.css');
    const photos = await exported(site, PHOTOS);
    expect(photos).toContain('/images/aaaa-1-hero.webp');
    const { files } = await pulled(site, {
      'src/styles.css': css.replace('.a {', '.b {'),
      [PHOTOS]: photos.replace('<div>', '<section>').replace('</div>', '</section>'),
    });
    expect(differences(site, files)).toEqual([PHOTOS, 'src/styles.css'].toSorted());
    expect(files.get('src/styles.css')).toBe(site.get('src/styles.css')!.replace('.a {', '.b {'));
    expect(files.get(PHOTOS)).toBe(
      site.get(PHOTOS)!.replace('<div>', '<section>').replace('</div>', '</section>'),
    );
  });

  it("the owner's README comes back to its own place; the generated one is ignored", async () => {
    const site = sites.tailwind!;
    const { files, plan } = await pulled(site, {
      'docs/README.md': '# Better notes\n',
      'README.md': 'mine now',
      'package.json': '{}',
      'src/orngpages/config.ts': 'export {};',
    });
    expect(plan.take.map((item) => item.path)).toEqual(['docs/README.md']);
    expect(plan.ignored.map((item) => item.path)).toEqual([
      'README.md',
      'package.json',
      'src/orngpages/config.ts',
    ]);
    expect(differences(site, files)).toEqual(['README.md']);
    expect(files.get('README.md')).toBe('# Better notes\n');
  });

  it('a new file and a deleted one', async () => {
    const site = sites.images!;
    const { files } = await pulled(site, {
      'src/components/Badge.tsx': 'export const Badge = () => <b>New</b>;\n',
      [PHOTOS]: null,
    });
    expect(differences(site, files)).toEqual([PHOTOS, 'src/components/Badge.tsx'].toSorted());
    expect(files.has(PHOTOS)).toBe(false);
  });

  it('database changes, keys, workflows and other folders never come in', async () => {
    const site = sites.supabase!;
    const { files, plan } = await pulled(site, {
      'supabase/migrations/20260102000000_more.sql': 'drop table notes;',
      'supabase/config.toml': '',
      'app/backend.json': '{}',
      '.env.dev': 'SECRET=1',
      'src/.env': 'SECRET=1',
      '.github/workflows/ci.yml': 'on: push',
      'server/index.js': '1',
      'supabase/functions/hello/index.ts': 'Deno.serve(() => new Response("hello"));\n',
    });
    expect(differences(site, files)).toEqual(['supabase/functions/hello/index.ts']);
    expect(plan.ignored.map((item) => item.path)).toEqual([
      '.env.dev',
      'app/backend.json',
      'src/.env',
      'supabase/config.toml',
      'supabase/migrations/20260102000000_more.sql',
    ]);
  });
});

describe('Both sides changed (GC11.3, GC11.5)', () => {
  it('merges different lines, and asks when they clash', async () => {
    const site = sites.images!;
    const photos = await exported(site, PHOTOS);
    const now = edit(site, PHOTOS, (text) => text.replace('</div>', '</div>{/* ours */}'));
    const fits = await pulled(
      site,
      { [PHOTOS]: photos.replace('function Photos', 'function Pictures') },
      { now },
    );
    expect(fits).toMatchObject({ merged: [PHOTOS], conflicts: [] });
    expect(fits.files.get(PHOTOS)).toBe(
      now.get(PHOTOS)!.replace('function Photos', 'function Pictures'),
    );

    const theirs = { [PHOTOS]: photos.replace('</div>', '</div>{/* theirs */}') };
    expect(await pulled(site, theirs, { now })).toMatchObject({ merged: [], conflicts: [PHOTOS] });
    const github = await pulled(site, theirs, { now, choices: { [PHOTOS]: 'github' } });
    expect(github.files.get(PHOTOS)).toContain('theirs');
    const ours = await pulled(site, theirs, { now, choices: { [PHOTOS]: 'ours' } });
    expect(differences(now, ours.files)).toEqual([]);
  });

  it('a file deleted on one side and changed on the other is asked about', async () => {
    const site = sites.images!;
    const now = edit(site, PHOTOS, (text) => `${text}\n`);
    const gone = await pulled(site, { [PHOTOS]: null }, { now });
    expect(gone.plan.conflicts).toMatchObject([{ path: PHOTOS, change: 'deleted_on_github' }]);
    const deletedHere = new Map(site);
    deletedHere.delete(PHOTOS);
    const back = await pulled(site, { [PHOTOS]: 'export {};' }, { now: deletedHere });
    expect(back.plan.conflicts).toMatchObject([{ path: PHOTOS, change: 'deleted_here' }]);
  });

  it("the app's rules are never pieced together from two versions", async () => {
    const site = sites.app!;
    const now = edit(site, 'app/schema.json', (text) => text.replace('{\n', '{\n  "a": 1,\n'));
    const result = await pulled(
      site,
      { 'app/schema.json': '{\n  "collections": []\n  ,"b": 1\n}\n' },
      { now },
    );
    expect(result.conflicts).toEqual(['app/schema.json']);
  });

  it('the same change on both sides is no change', async () => {
    const site = sites.images!;
    const now = edit(site, PHOTOS, (text) => `${text}// same\n`);
    const { files, plan } = await pulled(
      site,
      { [PHOTOS]: `${await exported(site, PHOTOS)}// same\n` },
      { now },
    );
    expect(differences(now, files)).toEqual([]);
    expect(plan.take).toEqual([]);
  });
});
