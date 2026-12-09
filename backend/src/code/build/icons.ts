import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ICON_MODULE } from '@repo/shared/app';
import { siteComponentsDir } from './vendor';

/**
 * BUILDER-QUALITY-PLAN BQ3.4: the full lucide icon set for site code, imported the way every shadcn/ui project does
 * (`import { Droplets } from 'lucide-react'`). Only the icons a site imports are bundled, into that site's own bundle,
 * each straight from its file, so the shared vendor bundle stays small and a build never parses the whole set.
 */

/** lucide-react as the kit ships it (same version as the kit's own icons). */
export const LUCIDE_DIR = dirname(
  require.resolve('lucide-react/package.json', { paths: [siteComponentsDir()] }),
);

/** Type-only names a site may import; they never reach the bundle. */
const TYPE_NAMES = new Set(['LucideIcon', 'LucideProps', 'IconNode']);

let iconFiles: Map<string, string> | null = null;

/** Every icon export name (`Droplets`, `DropletsIcon`, `LucideDroplets`, aliases like `Home`) → its module file. */
export function lucideIcons(): ReadonlyMap<string, string> {
  if (!iconFiles) {
    const barrel = readFileSync(join(LUCIDE_DIR, 'dist/esm/lucide-react.mjs'), 'utf8');
    iconFiles = new Map();
    for (const match of barrel.matchAll(/export \{([^}]+)\} from '\.\/icons\/([\w-]+\.mjs)';/g)) {
      const file = join(LUCIDE_DIR, 'dist/esm/icons', match[2]!);
      for (const name of match[1]!.matchAll(/default as (\w+)/g)) {
        iconFiles.set(name[1]!, file);
      }
    }
  }
  return iconFiles;
}

const IMPORT_RE = new RegExp(
  String.raw`import\s+(type\s+)?(\*\s+as\s+\w+|\{([^}]*)\})\s*from\s*['"]${ICON_MODULE}['"]`,
  'g',
);

/** The icon names the site's files import (types left out), and whether one imports the whole set (`* as`). */
export function importedIcons(files: ReadonlyMap<string, string>): {
  names: Set<string>;
  namespace: boolean;
} {
  const names = new Set<string>();
  let namespace = false;
  for (const [path, content] of files) {
    if (!/\.tsx?$/.test(path)) {
      continue;
    }
    for (const match of content.matchAll(IMPORT_RE)) {
      if (match[1]) {
        continue;
      }
      if (!match[3]) {
        namespace = true;
        continue;
      }
      for (const part of match[3].split(',')) {
        const name = part
          .trim()
          .replace(/\s+as\s+\w+$/, '')
          .trim();
        if (name && !name.startsWith('type ') && !TYPE_NAMES.has(name)) {
          names.add(name);
        }
      }
    }
  }
  return { names, namespace };
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

/** The closest real icon names, for an error that names a fix. */
export function closestIcons(name: string, count = 3): string[] {
  const wanted = name.toLowerCase();
  return [...lucideIcons().keys()]
    .filter((candidate) => !/^Lucide|Icon$/.test(candidate))
    .map((candidate) => ({
      candidate,
      score:
        distance(wanted, candidate.toLowerCase()) -
        (candidate.toLowerCase().includes(wanted) ? 3 : 0),
    }))
    .toSorted((a, b) => a.score - b.score)
    .slice(0, count)
    .map((entry) => entry.candidate);
}

/** The `lucide-react` module the bundler loads: exactly the icons the site imports. Errors name unknown icons. */
export function iconModule(files: ReadonlyMap<string, string>): {
  contents: string;
  errors: string[];
} {
  const { names, namespace } = importedIcons(files);
  const errors: string[] = namespace
    ? [`Import icons by name, e.g. import { Droplets } from '${ICON_MODULE}' (not the whole set).`]
    : [];
  const lines: string[] = [];
  for (const name of names) {
    const file = lucideIcons().get(name);
    if (file) {
      lines.push(`export { default as ${name} } from ${JSON.stringify(file)};`);
    } else {
      errors.push(
        `"${name}" isn't a lucide icon. Close ones: ${closestIcons(name).join(', ')}. All of lucide.dev/icons are available.`,
      );
    }
  }
  return { contents: lines.join('\n'), errors };
}

/** Types for the type check: every icon is a `LucideIcon`. */
export function iconDeclarations(): string {
  return [
    "import type { ForwardRefExoticComponent, RefAttributes, SVGProps } from 'react';",
    'export interface LucideProps extends SVGProps<SVGSVGElement> {',
    '  size?: string | number;',
    '  absoluteStrokeWidth?: boolean;',
    '}',
    "export type LucideIcon = ForwardRefExoticComponent<Omit<LucideProps, 'ref'> & RefAttributes<SVGSVGElement>>;",
    'export type IconNode = [elementName: string, attrs: Record<string, string>][];',
    ...[...lucideIcons().keys()].map((name) => `export declare const ${name}: LucideIcon;`),
  ].join('\n');
}
