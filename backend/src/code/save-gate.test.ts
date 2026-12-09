import {
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
  DEMO_PAGE_SECTIONS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { beforeAll, describe, expect, it } from 'vitest';
import { SiteBuildService } from './build/site-build.service';
import { sectionsToCode } from './convert/sections-to-code';
import { runSaveGate } from './save-gate';
import { syncScaffold } from './scaffold';
import { checkSyntax } from './syntax-check';

const builder = new SiteBuildService();

const SCHEMA = JSON.stringify({
  version: 1,
  collections: {
    people: {
      label: 'People',
      kind: 'content',
      fields: { name: { type: 'text', required: true }, city: { type: 'text' } },
      rules: { list: 'true', view: 'true' },
    },
  },
});

const PEOPLE = `import { useQuery } from '@orngpages/site-kit';

export default function People() {
  const people = useQuery('people');
  return (
    <main>
      {people.map((person) => (
        <p key={person.id}>
          {person.name} from {person.town}, {person.nickname}
        </p>
      ))}
    </main>
  );
}
`;

const ABOUT = `export default function About() {
  return <main><h1>About us</h1></main>;
}
`;

describe('runSaveGate (BUILD-REVIEW J2)', () => {
  let starter: Map<string, string>;
  beforeAll(async () => {
    starter = new Map(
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
    syncScaffold(starter);
  }, 60_000);

  /** The starter with `pages` added to site.json and `files` written. */
  function write(
    files: Record<string, string>,
    pages: { path: string; file: string; title: string }[],
  ) {
    const next = new Map(starter);
    const manifest = JSON.parse(next.get('site.json')!) as { pages: unknown[] };
    manifest.pages.push(...pages);
    next.set('site.json', JSON.stringify(manifest, null, 2));
    for (const [path, content] of Object.entries(files)) {
      next.set(path, content);
    }
    syncScaffold(next);
    return next;
  }

  it('adds a field a page uses to the collection it wrote, renames a close name, and saves', async () => {
    const next = write({ 'app/schema.json': SCHEMA, 'src/pages/People.tsx': PEOPLE }, [
      { path: '/people', file: 'src/pages/People.tsx', title: 'People' },
    ]);
    const strict = await runSaveGate({ builder, current: starter, next, forgiving: false });
    // Type mismatches don't refuse even an owner's save now: the site runs.
    expect(strict.ok).toBe(true);
    const result = await runSaveGate({ builder, current: starter, next, forgiving: true });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.schemaFixes).toEqual([
      { kind: 'added', collection: 'people', field: 'town', type: 'text' },
      { kind: 'added', collection: 'people', field: 'nickname', type: 'text' },
    ]);
    expect(result.files.get('app/schema.json')).toContain('"nickname"');
    expect(result.warnings).toEqual([]);
    expect(result.held).toEqual([]);
  }, 90_000);

  it('saves the files that build and keeps a broken new page as a draft, off site.json', async () => {
    const broken = ABOUT.replace('</h1>', '</h2>');
    const next = write({ 'src/pages/About.tsx': ABOUT, 'src/pages/Broken.tsx': broken }, [
      { path: '/about', file: 'src/pages/About.tsx', title: 'About' },
      { path: '/broken', file: 'src/pages/Broken.tsx', title: 'Broken' },
    ]);
    const syntax = await checkSyntax(next, ['src/pages/About.tsx', 'src/pages/Broken.tsx'], {
      repair: true,
    });
    expect(syntax.diagnostics.map((d) => d.file)).toEqual(['src/pages/Broken.tsx']);
    const all = await runSaveGate({
      builder,
      current: starter,
      next,
      syntaxProblems: syntax.diagnostics,
      forgiving: false,
    });
    expect(all.ok).toBe(false);
    const result = await runSaveGate({
      builder,
      current: starter,
      next,
      syntaxProblems: syntax.diagnostics,
      forgiving: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.files.has('src/pages/About.tsx')).toBe(true);
    expect(result.files.has('src/pages/Broken.tsx')).toBe(false);
    expect(result.files.get('site.json')).not.toContain('/broken');
    expect(result.held.map((file) => file.path)).toEqual(['src/pages/Broken.tsx']);
    expect(result.draft.map((file) => file.path).toSorted()).toEqual([
      'site.json',
      'src/pages/Broken.tsx',
    ]);
    expect(result.draft.find((file) => file.path === 'site.json')?.content).toContain('/broken');
  }, 90_000);

  it('never saves code the safety rules refuse; the rest still saves', async () => {
    const unsafe = ABOUT.replace(
      'export default function About() {',
      "export default function Feed() {\n  fetch('https://example.com');",
    );
    const next = write({ 'src/pages/About.tsx': ABOUT, 'src/pages/Feed.tsx': unsafe }, [
      { path: '/about', file: 'src/pages/About.tsx', title: 'About' },
      { path: '/feed', file: 'src/pages/Feed.tsx', title: 'Feed' },
    ]);
    const strict = await runSaveGate({ builder, current: starter, next, forgiving: false });
    expect(strict.ok).toBe(false);
    const result = await runSaveGate({ builder, current: starter, next, forgiving: true });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.files.has('src/pages/Feed.tsx')).toBe(false);
    expect([...result.files.values()].some((content) => content.includes('fetch('))).toBe(false);
    expect(result.held[0]?.path).toBe('src/pages/Feed.tsx');
  }, 90_000);

  it('still refuses an unknown name, and the whole write when nothing of it builds', async () => {
    const next = write({ 'src/pages/About.tsx': ABOUT.replace('<h1>', '<h1>{missingThing}') }, [
      { path: '/about', file: 'src/pages/About.tsx', title: 'About' },
    ]);
    const result = await runSaveGate({ builder, current: starter, next, forgiving: true });
    // Holding the page back leaves only site.json's own change, and that's off too: nothing to save.
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.diagnostics.map((d) => d.message).join('\n')).toContain(
      "Cannot find name 'missingThing'",
    );
  }, 90_000);

  it('leaves out a stray file name a model sends, never holding it as a draft', async () => {
    const next = write({ 'src/pages/About.tsx': ABOUT, 'PLACEHOLDER-MARKER': '{E}' }, [
      { path: '/about', file: 'src/pages/About.tsx', title: 'About' },
    ]);
    const result = await runSaveGate({ builder, current: starter, next, forgiving: true });
    expect(result.ok && result.dropped).toEqual(['PLACEHOLDER-MARKER']);
    expect(result.ok && result.held).toEqual([]);
    expect(result.ok && result.files.has('PLACEHOLDER-MARKER')).toBe(false);
    expect(result.ok && result.files.has('src/pages/About.tsx')).toBe(true);
    // Nothing else in the write: refused, so the model hears it once.
    const only = new Map(starter).set('PLACEHOLDER2', 'x');
    expect((await runSaveGate({ builder, current: starter, next: only, forgiving: true })).ok).toBe(
      false,
    );
  }, 90_000);
});
