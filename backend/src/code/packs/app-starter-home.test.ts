import { FIXTURE_ASSETS, FIXTURE_SETTINGS } from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from '../build/site-build.service';
import { sectionsToCode } from '../convert/sections-to-code';
import { copyProblems } from '../copy-lint';
import { syncScaffold } from '../scaffold';
import { APP_HOME_PATH, APP_STARTER_HOME, isEmptyHome } from './app-shared';
import { DESIGN_PACKS, renderPack } from '.';

describe('the app starter home (BUILDER-ENHANCEMENTS J10)', () => {
  it('knows an empty home from a real one', () => {
    expect(isEmptyHome(undefined)).toBe(true);
    expect(isEmptyHome('export default function Home() {\n  return <></>;\n}\n')).toBe(true);
    expect(
      isEmptyHome('export default function Home() {\n  return (\n    <>\n    </>\n  );\n}\n'),
    ).toBe(true);
    expect(isEmptyHome(APP_STARTER_HOME)).toBe(false);
    expect(
      isEmptyHome(
        "import Hero from '../sections/Hero';\n\nexport default function Home() {\n  return (\n    <>\n      <Hero />\n    </>\n  );\n}\n",
      ),
    ).toBe(false);
  });

  it('replaces the empty home an app with no sections starts with, and passes the build gate', async () => {
    const site = new Map(
      Object.entries(
        await sectionsToCode(
          {
            theme: THEME_PRESETS[0]!.theme,
            siteSettings: FIXTURE_SETTINGS,
            seo: {},
            sections: [],
            assets: FIXTURE_ASSETS,
          },
          2026,
        ),
      ),
    );
    expect(isEmptyHome(site.get(APP_HOME_PATH))).toBe(true);
    const pack = DESIGN_PACKS.find((candidate) => candidate.id === 'bright-social')!;
    for (const [path, content] of renderPack(pack, { type: 'Dating', photos: [] })) {
      site.set(path, content);
    }
    site.set(APP_HOME_PATH, APP_STARTER_HOME);
    syncScaffold(site);
    const build = await new SiteBuildService().build(site);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
    expect(copyProblems(site, [APP_HOME_PATH])).toEqual([]);
    expect(APP_STARTER_HOME).not.toMatch(/\u2014/);
  }, 90_000);
});
