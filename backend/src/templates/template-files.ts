import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { TEMPLATE_META_FILE } from '@repo/shared';

function walk(dir: string, root: string, files: Record<string, string>): void {
  for (const name of readdirSync(dir).toSorted()) {
    if (name.startsWith('.')) {
      continue;
    }
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path, root, files);
    } else {
      files[relative(root, path).split(sep).join('/')] = readFileSync(path, 'utf8');
    }
  }
}

/** One unzipped template package on disk: path → content, as an upload sends it. */
export function readTemplateDir(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  walk(dir, dir, files);
  return files;
}

/** `dir` itself when it's a template (it has `template.json`), otherwise every template folder directly in it. */
export function findTemplateDirs(dir: string): string[] {
  if (existsSync(join(dir, TEMPLATE_META_FILE))) {
    return [dir];
  }
  return readdirSync(dir)
    .filter((name) => !name.startsWith('.'))
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isDirectory() && existsSync(join(path, TEMPLATE_META_FILE)))
    .toSorted();
}
