import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** OPEN-ISSUES O30: the finished site every flow starts from (no AI, no templates), shared with `ai:eval`. */
const ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../backend/test/fixtures/starter-site',
);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function starterSiteFiles(): { path: string; content: string }[] {
  return walk(ROOT).map((path) => ({
    path: relative(ROOT, path).split('\\').join('/'),
    content: readFileSync(path, 'utf8'),
  }));
}
