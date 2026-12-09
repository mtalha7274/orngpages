import { AppSchemaSchema, parseSeed } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { starterFields } from '../../agent/runner/stages/app-seed';
import { seededStarterHome } from '../packs/app-shared';
import { APPS, appFiles } from '../../../test/app-set/apps';
import { baseProject, gateWrite, writeFiles } from '../../../test/app-set/harness';
import { autofix } from '../autofix';
import { syncScaffold } from '../scaffold';
import { appDataCheck } from './app-data-check';
import { Prerenderer } from './prerender';
import { SiteBuildService } from './site-build.service';
import { loadVendorBundles } from './vendor';

const dating = APPS.find((app) => app.id === 'dating')!;

let saved: Promise<Map<string, string>> | undefined;

/** The dating app as its first build saves it (through the gate, autofix included), then `change`d. */
async function datingSite(
  change?: (files: Map<string, string>) => void,
): Promise<Map<string, string>> {
  saved ??= baseProject(dating.pack, dating.type).then(async (base) => {
    const result = await gateWrite(base, await writeFiles(appFiles(dating)));
    if (!result.ok) {
      throw new Error(result.message);
    }
    return result.files;
  });
  const files = new Map(await saved);
  change?.(files);
  syncScaffold(files);
  return files;
}

/** Matches.tsx reads a value its records don't have, the way a model's screen crashes on real data. */
function crashOnMatch(files: Map<string, string>): void {
  const source = files.get('src/pages/Matches.tsx')!;
  files.set(
    'src/pages/Matches.tsx',
    source.replace(
      'const entries = matches.records.map((match) => {',
      'const entries = matches.records.map((match) => {\n    void (match as unknown as { meta: { note: string } }).meta.note;',
    ),
  );
}

describe('the build check renders the real screen (BUILDER-ENHANCEMENTS J6)', () => {
  it('renders app pages signed in as $me with the seed rows, route params from the seed', async () => {
    const files = await datingSite();
    const build = await new SiteBuildService().build(files);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
    const check = appDataCheck(build.manifest!, build.app, files)!;
    expect(check.standIn).toBe(false);
    const chat = check.pages.find((page) => page.path === '/chat/:matchId')!;
    expect(chat.params?.matchId).toBe(check.seeded.as.collections.matches![0]!.id);
    const rendered = await new Prerenderer(async () => (await loadVendorBundles()).server).renderAs(
      build.js,
      build.manifest!,
      { mode: 'static', year: 2026 },
      check.pages,
      check.seeded.as,
      check.seeded.data,
    );
    expect(rendered.ok).toBe(true);
    // The seeded match (Chloe) and her message show on the screens a member opens.
    expect(rendered.ok && rendered.pages['/matches']).toContain('Chloe');
    expect(rendered.ok && rendered.pages['/chat/:matchId']).toContain('Biscuit says hello');
  }, 120_000);

  it('refuses a page that crashes on the sample data or on empty lists, naming the page', async () => {
    const build = await new SiteBuildService().build(await datingSite(crashOnMatch));
    expect(build.ok).toBe(false);
    expect(build.diagnostics[0]).toMatchObject({ file: 'src/pages/Matches.tsx' });
    expect(build.diagnostics[0]!.message).toMatch(
      /Page \/matches crashed when a signed-in member opens it with the sample data: .*'note'/,
    );
  }, 120_000);

  it('only warns when the rows it crashed on are stand-ins (no seed)', async () => {
    const build = await new SiteBuildService().build(
      await datingSite((files) => {
        files.delete('app/seed.json');
        crashOnMatch(files);
      }),
    );
    expect(build.ok).toBe(true);
    expect(build.warnings.some((warning) => /Page \/matches crashed/.test(warning.message))).toBe(
      true,
    );
  }, 120_000);

  it('turns on render: "app" for a page that uses the app hooks', async () => {
    const files = await datingSite();
    const manifest = JSON.parse(files.get('site.json')!) as { pages: { render?: string }[] };
    delete manifest.pages[1]!.render;
    files.set('site.json', JSON.stringify(manifest));
    const notes: string[] = [];
    expect(autofix(files, ['site.json'], () => false, notes)).toContain('site.json');
    expect((JSON.parse(files.get('site.json')!) as typeof manifest).pages[1]!.render).toBe('app');
    expect(notes.join('\n')).toMatch(/\/matches now has render: "app"/);
  });
});

describe('the starter Home with sample data (J4 with J10)', () => {
  it('lists the main collection of the seed and passes the build gate', async () => {
    const files = await datingSite((tree) => {
      const schema = AppSchemaSchema.parse(JSON.parse(tree.get('app/schema.json')!));
      const fields = starterFields(schema, parseSeed(tree.get('app/seed.json')).seed, [
        'profiles',
      ])!;
      expect(fields).toMatchObject({
        collection: 'profiles',
        title: 'name',
        photo: { field: 'photos', many: true },
      });
      tree.set('src/pages/Home.tsx', seededStarterHome(fields));
    });
    const build = await new SiteBuildService().build(files);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
    expect(
      seededStarterHome(
        starterFields(
          AppSchemaSchema.parse(JSON.parse(files.get('app/schema.json')!)),
          parseSeed(files.get('app/seed.json')).seed,
          [],
        )!,
      ),
    ).not.toMatch(/—/);
  }, 120_000);
});
