import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CodeStoreService } from '../../src/code/code-store.service';
import { ENTITIES } from '../../src/database/entities';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { closeResetStateConnection, resetState } from './reset';
import { createTestApp, type TestApp } from '../test-app';

function photo(src: string) {
  return {
    kind: 'write' as const,
    path: 'src/components/Photo.tsx',
    content: `export default function Photo() {\n  return <img src="${src}" alt="" />;\n}\n`,
  };
}

describe('CodeStore owner saves (C8.4)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let store: CodeStoreService;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    store = testApp.app.get(CodeStoreService);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('merges an owner save onto a newer head unless the same file changed', async () => {
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: user.id });
    // A section-era project (read-only rows), converted to code on first use.
    for (const [order, type] of (['navbar', 'hero', 'footer'] as const).entries()) {
      // eslint-disable-next-line no-await-in-loop -- order matters
      await sectionFactory(dataSource)({ projectId: project.id, type, order });
    }
    await store.ensureCode(project.id);
    const base = (await store.head(project.id)).versionId;
    const files = await store.readFiles(project.id);
    const hero = [...files.keys()].find((path) => path.startsWith('src/sections/Hero'))!;
    const css = 'src/styles.css';

    // The AI changes the hero after the owner opened the editor.
    const orngpages = await store.applyEdits(
      project.id,
      user.id,
      [{ kind: 'replace', path: hero, old: 'Test Business', new: 'Crystal pools' }],
      { source: 'AI', summary: 'hero' },
    );
    expect(orngpages.ok).toBe(true);

    // The owner's save of a different file goes through on top of the AI's change.
    const other = await store.applyEdits(
      project.id,
      user.id,
      [{ kind: 'write', path: css, content: `${files.get(css) ?? ''}\n.x { color: red; }\n` }],
      { source: 'OWNER', summary: 'css', baseVersionId: base },
    );
    expect(other.ok).toBe(true);
    expect((await store.readFiles(project.id)).get(hero)).toContain('Crystal pools');

    // Saving the hero from the stale base is a conflict and leaves the AI's text alone.
    const same = await store.applyEdits(
      project.id,
      user.id,
      [
        {
          kind: 'write',
          path: hero,
          content: files.get(hero)!.replace('Test Business', 'Blue pools'),
        },
      ],
      { source: 'OWNER', summary: 'hero', baseVersionId: base },
    );
    expect(same).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect((await store.readFiles(project.id)).get(hero)).toContain('Crystal pools');
  });

  it("refuses images from another site's uploads, allows this site's and the library (B5.4.7)", async () => {
    const user = await userFactory(dataSource)();
    const project = await projectFactory(dataSource)({ userId: user.id });
    await store.ensureCode(project.id);
    const base = process.env.ASSETS_PUBLIC_BASE_URL ?? 'http://localhost:9000/orngpages-assets';
    const meta = { source: 'OWNER' as const, summary: 'photo' };

    const foreign = await store.applyEdits(
      project.id,
      user.id,
      [
        photo(
          `${base}/assets/01a0cf5e-0000-7000-8000-000000000000/01a0cf82-0000-7000-8000-000000000000/960.webp`,
        ),
      ],
      meta,
    );
    expect(foreign).toMatchObject({ ok: false, code: 'EDIT_FAILED' });

    // O30: the retired templates' shared `_library` images are no longer allowed either.
    const library = await store.applyEdits(
      project.id,
      user.id,
      [photo(`${base}/assets/_library/pools/pool-1.webp`)],
      meta,
    );
    expect(library).toMatchObject({ ok: false, code: 'EDIT_FAILED' });

    const elsewhere = await store.applyEdits(
      project.id,
      user.id,
      [photo('https://images.example.com/team.jpg')],
      meta,
    );
    expect(elsewhere.ok).toBe(true);
  });
});
