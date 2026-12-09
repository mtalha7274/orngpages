import { posix } from 'node:path';

/**
 * DYNAMIC-SITES-PLAN §20.5, DY2.9: who uses what in a site's code, from the files themselves (import statements and
 * kit calls), so it's never stale. Feeds `find_usages`, `APP.md` ("used by") and the ranked file list in the context.
 */

export interface FileUsage {
  /** Site files this one imports (resolved paths). */
  imports: string[];
  /** Site files that import this one. */
  importedBy: string[];
  /** Collections it reads (`useQuery('products')`, `useRecord('products')`, `useRelated('categories', …)`). */
  collections: string[];
  /** Names it imports from `@orngpages/site-kit` (components, hooks, store islands). */
  kit: string[];
}

export type UsageIndex = Record<string, FileUsage>;

const IMPORT_RE = /\bimport\s+(?:type\s+)?(?:([\s\S]*?)\s+from\s+)?['"]([^'"]+)['"]/g;
const COLLECTION_RE =
  /\buse(?:Query|Record|Related)\s*(?:<[^>]*>)?\s*\(\s*['"]([a-z][a-z0-9_]*)['"]/g;
const RECORD_OF_RE = /\bRecordOf<\s*['"]([a-z][a-z0-9_]*)['"]\s*>/g;
const EXTENSIONS = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];

function resolve(
  from: string,
  specifier: string,
  files: ReadonlyMap<string, string>,
): string | null {
  const target = posix.normalize(posix.join(posix.dirname(from), specifier)).replace(/^\//, '');
  for (const extension of EXTENSIONS) {
    if (files.has(target + extension)) {
      return target + extension;
    }
  }
  return null;
}

function namedImports(clause: string | undefined): string[] {
  const braces = clause ? /\{([^}]*)\}/.exec(clause)?.[1] : undefined;
  return braces
    ? braces
        .split(',')
        .map((part) =>
          part
            .replace(/^\s*type\s+/, '')
            .split(/\s+as\s+/)[0]!
            .trim(),
        )
        .filter(Boolean)
    : [];
}

export function buildUsageIndex(files: ReadonlyMap<string, string>): UsageIndex {
  const index: UsageIndex = {};
  const code = [...files.keys()].filter((path) => /\.(?:tsx?|css)$/.test(path));
  for (const path of code) {
    index[path] = { imports: [], importedBy: [], collections: [], kit: [] };
  }
  for (const path of code) {
    const source = files.get(path)!;
    const entry = index[path]!;
    if (path.endsWith('.css')) {
      continue;
    }
    for (const match of source.matchAll(IMPORT_RE)) {
      const specifier = match[2]!;
      if (specifier === '@orngpages/site-kit') {
        entry.kit.push(...namedImports(match[1]));
      } else if (specifier.startsWith('.')) {
        const target = resolve(path, specifier, files);
        if (target && !entry.imports.includes(target)) {
          entry.imports.push(target);
          index[target]?.importedBy.push(path);
        }
      }
    }
    const collections = new Set<string>();
    for (const match of source.matchAll(COLLECTION_RE)) {
      collections.add(match[1]!);
    }
    for (const match of source.matchAll(RECORD_OF_RE)) {
      collections.add(match[1]!);
    }
    entry.collections = [...collections];
    entry.kit = [...new Set(entry.kit)];
  }
  return index;
}

/** Files that use a collection, a kit export, or import a file. */
export function findUsages(
  index: UsageIndex,
  query: { collection?: string; component?: string; file?: string },
): string[] {
  return Object.entries(index)
    .filter(
      ([, usage]) =>
        (query.collection !== undefined && usage.collections.includes(query.collection)) ||
        (query.component !== undefined && usage.kit.includes(query.component)) ||
        (query.file !== undefined && usage.imports.includes(query.file)),
    )
    .map(([path]) => path)
    .toSorted();
}
