import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The production image installs `dependencies` only (2026-11-11: a value import from `@ai-sdk/provider`, a
 * devDependency, crashed the api on start). Source outside tests may import a devDependency for types only.
 */
const root = join(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const devOnly = new Set(
  Object.keys(pkg.devDependencies ?? {}).filter((name) => !pkg.dependencies?.[name]),
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.(test|spec|test-helper)\.tsx?$/.test(name) ? [path] : [];
  });
}

/** `import x`, `import { a, type b }` (any non-type name), `export … from`, `require()` and `import()`. */
const VALUE_IMPORT_RE =
  /^\s*(?:import\s+(?!type\s)([\s\S]*?)\s+from|export\s+(?!type\s)[\s\S]*?\s+from)\s+['"]([^'"]+)['"]|(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/gm;

function onlyTypes(clause: string | undefined): boolean {
  if (!clause) return false;
  const named = /^\{([\s\S]*)\}$/.exec(clause.trim());
  return Boolean(named && named[1]!.split(',').every((part) => /^\s*(type\s|$)/.test(part)));
}

describe('runtime imports', () => {
  it('never load a devDependency (the production image does not have them)', () => {
    const problems: string[] = [];
    for (const file of sourceFiles(join(root, 'src'))) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(VALUE_IMPORT_RE)) {
        const spec = match[2] ?? match[3]!;
        const name = spec.startsWith('@')
          ? spec.split('/').slice(0, 2).join('/')
          : spec.split('/')[0]!;
        if (devOnly.has(name) && !onlyTypes(match[1])) {
          problems.push(`${relative(root, file)}: ${spec}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
