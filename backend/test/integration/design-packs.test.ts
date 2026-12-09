import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunChecks } from '../../src/agent/runner/stages/checks';
import { RunDesignPack } from '../../src/agent/runner/stages/design-pack';
import { SiteScreenshotService } from '../../src/code/build/site-screenshots';
import { BLOCKS, blocksFor, RECIPES, type SectionBlock } from '../../src/code/blocks';
import { CodeStoreService } from '../../src/code/code-store.service';
import { DESIGN_PACKS, type DesignPack } from '../../src/code/packs';
import { type AgentRunEntity, ENTITIES, type ProjectEntity } from '../../src/database/entities';
import { blockTexts, replaceBlockText } from '../../src/code/tools/block.tools';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { browserRan } from '../require-browser';
import { closeResetStateConnection, resetState } from './reset';
import { createTestApp, type TestApp } from '../test-app';

const sectionsOf = (paths: Iterable<string>) =>
  [...paths].filter((path) => path.startsWith('src/sections/')).toSorted();

/** BUILDER-QUALITY-PLAN BQ4.4: a never-built project starts from a design pack through the real build gate. */
describe('design packs', () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  /** A new project, still the converted starter, with the pack applied for this request. */
  async function applied(
    pack: DesignPack,
    request = { text: 'pool cleaning', store: false },
  ): Promise<{ project: ProjectEntity; files: Map<string, string> }> {
    const store = testApp.app.get(CodeStoreService);
    const packs = testApp.app.get(RunDesignPack);
    const checks = testApp.app.get(RunChecks);
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({
      userId: user.id,
      businessType: 'pool cleaning',
      firstBuildCompletedAt: null,
    });
    for (const [order, type] of (['navbar', 'hero', 'services', 'footer'] as const).entries()) {
      // eslint-disable-next-line no-await-in-loop -- order matters
      await sectionFactory(dataSource)({ projectId: project.id, type, order });
    }
    await store.ensureCode(project.id);
    expect(await checks.stillStarter(project.id, await store.readFiles(project.id))).toBe(true);
    const run = { id: '00000000-0000-7000-8000-000000000001' } as AgentRunEntity;
    const placed = await packs.apply(run, project, pack, request);
    expect(placed?.id).toBe(pack.id);
    expect((await packs.applied(project.id, request))?.blocks).toEqual(placed?.blocks);
    const files = await store.readFiles(project.id);
    expect(files.get('src/styles.css')).toContain('@import "tailwindcss";');
    expect(JSON.parse(files.get('theme.json')!)).toMatchObject({ preset: pack.theme.preset });
    expect((await store.buildCurrent(project.id)).ok).toBe(true);
    return { project, files };
  }

  const LOOKS = DESIGN_PACKS.filter((pack) => pack.kind === 'website');
  /** A request for each kind of business, so every recipe is applied in some look. */
  const REQUESTS = [
    { text: 'pool cleaning', store: false },
    { text: 'a bakery that sells cakes online', store: true },
    { text: 'a cosy cafe', store: false },
    { text: 'a hair salon', store: false },
    { text: 'a freelance photographer', store: false },
    { text: 'a wedding venue', store: false },
  ];

  it.each(LOOKS.map((pack, index) => [pack.id, pack, REQUESTS[index % REQUESTS.length]!] as const))(
    'PQ5: applies the %s look with a home page composed from blocks; its unchanged sections count as unfinished',
    async (_, pack, request) => {
      const { project, files } = await applied(pack, request);
      const placed = sectionsOf(files.keys());
      // EN15.D2 (2026-11-09): a store's home page is the shop itself, so its look places no home sections.
      expect(request.store ? placed.length === 0 : placed.length >= 3).toBe(true);
      const problems = await testApp.app.get(RunChecks).siteProblems(project);
      expect(
        problems.filter((problem) => problem.includes("design pack's sample copy")),
      ).toHaveLength(placed.length);
      const built = await testApp.app.get(CodeStoreService).buildCurrent(project.id, 'static');
      const checks = await testApp.app.get(SiteScreenshotService).inspect(built, ['/']);
      if (!browserRan(checks, `the ${pack.id} look`)) return;
      expect(checks[0]!.problems.filter((problem) => problem.includes('color-contrast'))).toEqual(
        [],
      );
    },
  );

  /** BQ11.8: what a block's copy becomes in the "long" variant: the same words, then a long sentence. */
  const LONG =
    ' with weekly visits, honest prices and a team that knows every pool, spa and fountain in the neighbourhood';

  /**
   * Every section block a look can use, on one page in that look. `typical`: stock photos and the block's own copy.
   * `hard` (BQ11.8): no photos (empty spots) and every text much longer, as owners' real copy often is.
   */
  async function everyBlock(pack: DesignPack, variant: 'typical' | 'hard') {
    const { project, files } = await applied(pack);
    const blocks = RECIPES.flatMap((recipe) => recipe.slots.map(({ slot }) => slot))
      .concat(['steps', 'faq', 'gallery', 'cta'])
      .filter((slot, index, all) => all.indexOf(slot) === index)
      .flatMap((slot) => blocksFor(slot, pack) as SectionBlock[]);
    expect(blocks.length).toBeGreaterThan(10);
    const content = (block: SectionBlock, index: number) => {
      let source = block.source
        .replace(`export default function ${block.name}(`, `export default function Block${index}(`)
        .replaceAll('{{type}}', 'Pool cleaning');
      if (variant === 'hard') {
        // Headings and paragraphs get long; a button's or a link's words stay a label.
        const label = (copy: string) =>
          new RegExp(
            `<(?:a|Link|Button|button)\\b[^>]*>\\s*${copy.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
          ).test(source);
        for (const text of blockTexts(source).filter((copy) => !label(copy))) {
          source = replaceBlockText(source, text, `${text}${LONG}`) ?? source;
        }
      }
      return source
        .replaceAll(
          /\{\{photo(?:\.wide)?\.\d+\}\}/g,
          variant === 'hard' ? '' : 'https://images.pexels.com/photos/1/pexels-photo-1.jpeg',
        )
        .replaceAll(/\{\{alt\.\d+\}\}/g, variant === 'hard' ? '' : 'A photo');
    };
    const edits = [
      ...blocks.map((block, index) => ({
        kind: 'write' as const,
        path: `src/sections/Block${index}.tsx`,
        content: content(block, index),
      })),
      {
        kind: 'write' as const,
        path: 'src/pages/Home.tsx',
        content: [
          ...blocks.map(
            (_block, index) => `import Block${index} from '../sections/Block${index}';`,
          ),
          'export default function Home() {',
          `  return (<>${blocks.map((_block, index) => `<Block${index} />`).join('')}</>);`,
          '}',
        ].join('\n'),
      },
      ...[...files.keys()]
        .filter((path) => path.startsWith('src/sections/'))
        .map((path) => ({ kind: 'delete' as const, path })),
    ];
    const store = testApp.app.get(CodeStoreService);
    const result = await store.applyEdits(project.id, project.userId, edits, {
      source: 'MIGRATION',
      summary: 'Every block',
    });
    expect(result.ok ? 'ok' : result.message).toBe('ok');
    expect(BLOCKS.length).toBeGreaterThan(blocks.length);
    const built = await store.buildCurrent(project.id, 'static');
    return testApp.app.get(SiteScreenshotService).inspect(built, ['/']);
  }

  // The third benchmark run found Warm editorial's step numbers at 2.5:1 on its own dark band.
  it.each(LOOKS.map((pack) => [pack.id, pack] as const))(
    'PQ5.2: every section block that suits %s builds in it with readable contrast',
    async (_, pack) => {
      const checks = await everyBlock(pack, 'typical');
      if (!browserRan(checks, `every block in ${pack.id}`)) return;
      expect(checks[0]!.problems.filter((problem) => problem.includes('color-contrast'))).toEqual(
        [],
      );
    },
  );

  it.each(LOOKS.map((pack) => [pack.id, pack] as const))(
    'BQ11.8: every block in %s stays readable and fits a phone with long copy and no photos',
    async (_, pack) => {
      const checks = await everyBlock(pack, 'hard');
      if (!browserRan(checks, `every block in ${pack.id}, long copy`)) return;
      expect(
        checks[0]!.problems.filter(
          (problem) => problem.includes('color-contrast') || problem.startsWith('On phones'),
        ),
      ).toEqual([]);
    },
  );

  it.each(
    DESIGN_PACKS.filter((pack) => pack.kind === 'app').map((pack) => [pack.id, pack] as const),
  )('applies the %s app pack: its components, the pages left for the build', async (_, pack) => {
    const { files } = await applied(pack);
    expect(files.has('src/components/app/AppShell.tsx')).toBe(true);
    expect(sectionsOf(files.keys()).length).toBeGreaterThan(0);
  });
});
