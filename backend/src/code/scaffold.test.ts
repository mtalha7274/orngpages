import { isCodeFilePath } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { describe, expect, it } from 'vitest';
import { SiteBuildService } from './build/site-build.service';
import { applyEdit, checkEditAllowed, EditError } from './code-store.service';
import { sectionsToCode } from './convert/sections-to-code';
import { renameWithImports } from './imports';
import { README_PATH, readmeTemplate, scaffoldFiles, syncScaffold } from './scaffold';

describe('path rules (D1.1)', () => {
  it.each([
    ['README.md', true],
    ['docs/notes.md', true],
    ['src/data/prices.json', true],
    ['src/components/.gitkeep', true],
    ['src/Hero.module.css', true],
    ['src/a/b/c/d/e/f/g.tsx', false],
    ['src/.hidden.ts', false],
    ['lib/util.ts', false],
  ])('%s → %s', (path, allowed) => expect(isCodeFilePath(path)).toBe(allowed));
});

describe('renameWithImports (D2.2)', () => {
  it('rewrites imports of the moved file and its own imports', () => {
    const files = new Map([
      ['src/sections/Hero.tsx', "import Card from './Card';\nimport data from '../data.json';\n"],
      ['src/sections/Card.tsx', "import './card.css';\nexport default function Card() {}\n"],
      ['src/sections/card.css', '.card {}'],
      ['src/data.json', '{}'],
      ['src/styles.css', "@import './sections/card.css';"],
    ]);
    renameWithImports(files, 'src/sections/Card.tsx', 'src/components/ui/Card.tsx');
    renameWithImports(files, 'src/sections/card.css', 'src/components/ui/card.css');
    expect(files.get('src/sections/Hero.tsx')).toBe(
      "import Card from '../components/ui/Card';\nimport data from '../data.json';\n",
    );
    expect(files.get('src/components/ui/Card.tsx')).toContain("import './card.css';");
    expect(files.get('src/styles.css')).toBe("@import './components/ui/card.css';");
  });
});

describe('managed files (D1.4)', () => {
  it('refuses owner and AI edits to managed files and removing required ones', () => {
    expect(() => checkEditAllowed({ kind: 'write', path: 'src/App.tsx', content: '' })).toThrow(
      EditError,
    );
    expect(() => checkEditAllowed({ kind: 'delete', path: 'site.json' })).toThrow(/needs it/);
    expect(() =>
      checkEditAllowed({ kind: 'rename', from: 'src/Layout.tsx', to: 'src/Shell.tsx' }),
    ).toThrow(/needs it/);
    expect(() => checkEditAllowed({ kind: 'delete', path: 'src/sections/Hero.tsx' })).not.toThrow();
  });

  it('drops a folder marker once the folder holds a file', () => {
    const files = new Map([
      ['src/components/.gitkeep', ''],
      ['src/empty/.gitkeep', ''],
    ]);
    applyEdit(files, { kind: 'write', path: 'src/components/Card.tsx', content: '' });
    syncScaffold(files);
    expect(files.has('src/components/.gitkeep')).toBe(false);
    expect(files.has('src/empty/.gitkeep')).toBe(true);
  });
});

describe('scaffold (D1.2, D1.5)', () => {
  it('generates App.tsx from site.json, and the build ignores the scaffold', async () => {
    const files = new Map(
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
    syncScaffold(files);
    expect(scaffoldFiles(files)).toEqual(scaffoldFiles(new Map(files)));
    expect(files.get('src/App.tsx')).toContain("import Page0 from './pages/Home';");
    files.set(README_PATH, readmeTemplate(files));
    files.set('src/components/.gitkeep', '');
    files.set('src/data/hours.json', '{ "open": "9am" }');
    files.set(
      'src/sections/Hours.tsx',
      "import hours from '../data/hours.json';\nexport default function Hours() {\n  return <p>{hours.open}</p>;\n}\n",
    );
    const build = await new SiteBuildService().build(files);
    expect(build.diagnostics).toEqual([]);
    expect(build.ok).toBe(true);
  });
});
