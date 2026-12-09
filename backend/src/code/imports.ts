import { posix } from 'node:path';
import { parseSync } from 'oxc-parser';

/** How the build resolves a relative import (site-bundler `virtualFs`), in the same order. */
const EXTENSIONS = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];

interface Specifier {
  value: string;
  /** Offsets of the string literal, quotes included. */
  start: number;
  end: number;
}

const CSS_IMPORT_RE = /@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/g;

/** Every relative `import … from '…'` / `export … from '…'` / CSS `@import` in a file. */
function relativeSpecifiers(path: string, source: string): Specifier[] {
  let found: Specifier[] = [];
  if (path.endsWith('.css')) {
    found = [...source.matchAll(CSS_IMPORT_RE)].map((match) => {
      const start = match.index + match[0].indexOf(match[1]! + match[2]!);
      return { value: match[2]!, start, end: start + match[2]!.length + 2 };
    });
  } else if (/\.tsx?$/.test(path)) {
    const { module } = parseSync(path, source);
    found = [
      ...module.staticImports.map((entry) => entry.moduleRequest),
      ...module.staticExports.flatMap((entry) =>
        entry.entries.flatMap((item) => (item.moduleRequest ? [item.moduleRequest] : [])),
      ),
    ];
  }
  return found.filter((spec) => spec.value.startsWith('.'));
}

export function resolveImport(
  files: ReadonlyMap<string, string>,
  importer: string,
  specifier: string,
): string | null {
  const target = posix.normalize(posix.join(posix.dirname(importer), specifier));
  for (const extension of EXTENSIONS) {
    if (files.has(target + extension)) {
      return target + extension;
    }
  }
  return null;
}

/** The specifier `importer` should use for `target`, in the style of the one it had (`./Hero`, `./data.json`). */
function specifierFor(importer: string, target: string, previous: string): string {
  let next = posix.relative(posix.dirname(importer), target);
  if (!/\.(?:tsx?|css|json)$/.test(previous) && /\.tsx?$/.test(next)) {
    next = next.replace(/\.tsx?$/, '');
    if (/(?:^|\/)index$/.test(next) && !/(?:^|\/)index$/.test(previous)) {
      next = next.replace(/\/?index$/, '') || '.';
    }
  }
  return next.startsWith('.') ? next : `./${next}`;
}

function replaceSpecifiers(source: string, replacements: Array<Specifier & { next: string }>) {
  let out = source;
  for (const spec of replacements.toSorted((a, b) => b.start - a.start)) {
    const quote = out[spec.start]!;
    out = `${out.slice(0, spec.start)}${quote}${spec.next}${quote}${out.slice(spec.end)}`;
  }
  return out;
}

/**
 * docs/archive/CODE-VIEW-PLAN.md D2.2: moves `from` to `to` in `files` and rewrites the relative imports that pointed at
 * it, plus the moved file's own relative imports (its folder changed). A folder move is a batch of these, one
 * file at a time, which keeps imports between the moved files right too.
 */
export function renameWithImports(files: Map<string, string>, from: string, to: string): void {
  const moved = files.get(from)!;
  const pending = new Map<string, Array<Specifier & { next: string }>>();
  for (const [path, source] of files) {
    if (path === from) {
      continue;
    }
    const hits = relativeSpecifiers(path, source)
      .filter((spec) => resolveImport(files, path, spec.value) === from)
      .map((spec) => Object.assign(spec, { next: specifierFor(path, to, spec.value) }));
    if (hits.length > 0) {
      pending.set(path, hits);
    }
  }
  const own = relativeSpecifiers(from, moved).flatMap((spec) => {
    const target = resolveImport(files, from, spec.value);
    return target ? [Object.assign(spec, { next: specifierFor(to, target, spec.value) })] : [];
  });
  files.delete(from);
  files.set(to, replaceSpecifiers(moved, own));
  for (const [path, hits] of pending) {
    files.set(path, replaceSpecifiers(files.get(path)!, hits));
  }
}
