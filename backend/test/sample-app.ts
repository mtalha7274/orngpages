import { APP_DATA_PATH, SAMPLE_DATA_FILE } from '@repo/shared/app';
import type { ProjectEntity } from '../src/database/entities';
import { CodeStoreService } from '../src/code/code-store.service';
import { APPS, sampleAppFiles } from './app-set/apps';
import { baseProject } from './app-set/harness';
import type { TestApp } from './test-app';

const FIXED_FILES =
  /^(?:package\.json|index\.html|vite\.config\.ts|tsconfig\.json|src\/main\.tsx|src\/App\.tsx)$/;

/** Turns a built project into one of the app set's apps, on sample data, as a sample-mode first build saves it. */
export async function writeSampleApp(testApp: TestApp, project: ProjectEntity, id: string) {
  const store = testApp.app.get(CodeStoreService);
  await store.ensureCode(project.id);
  await store.applyEdits(
    project.id,
    project.userId,
    [{ kind: 'write', path: APP_DATA_PATH, content: SAMPLE_DATA_FILE }],
    { source: 'MIGRATION', summary: 'Started on sample data' },
  );
  const app = APPS.find((candidate) => candidate.id === id)!;
  const files = await baseProject(app.pack, app.type);
  for (const [path, content] of sampleAppFiles(app)) files.set(path, content);
  const current = await store.readFiles(project.id);
  const saved = await store.applyEdits(
    project.id,
    project.userId,
    [...files]
      .filter(([path, content]) => current.get(path) !== content && !FIXED_FILES.test(path))
      .map(([path, content]) => ({ kind: 'write' as const, path, content })),
    { source: 'AI', summary: `The ${id} app`, saveWhatBuilds: true },
  );
  if (!saved.ok) throw new Error(saved.message);
  return store;
}
