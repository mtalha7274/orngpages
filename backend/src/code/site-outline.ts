import {
  LAYOUT_PATH,
  sectionIdForFile,
  SITE_MANIFEST_PATH,
  SiteManifestSchema,
} from '@repo/shared';

/** Components a file renders, in order (`<Hero />` → `Hero`), resolved to the section files they import. */
function sectionsIn(source: string, files: ReadonlyMap<string, string>): string[] {
  const imports = new Map(
    [...source.matchAll(/^import (\w+) from '(?:\.\.?\/)+sections\/(\w+)';$/gm)].map((match) => [
      match[1]!,
      `src/sections/${match[2]!}.tsx`,
    ]),
  );
  return [...source.matchAll(/<([A-Z]\w*)\s*\/>/g)]
    .map((match) => imports.get(match[1]!))
    .filter((path): path is string => path !== undefined && files.has(path));
}

function line(path: string): string {
  return `    - ${sectionIdForFile(path) ?? path} (${path})`;
}

/** The site at a glance for the AI's context (C5.3): pages, the sections on each, and where they live. */
export function siteOutline(
  files: ReadonlyMap<string, string>,
  { compact = false }: { compact?: boolean } = {},
): string[] {
  let manifest;
  try {
    manifest = SiteManifestSchema.parse(JSON.parse(files.get(SITE_MANIFEST_PATH) ?? ''));
  } catch {
    return ['(site.json is invalid; read and fix it first)'];
  }
  const layout = files.get(LAYOUT_PATH) ?? '';
  // Compact (context over budget, B9.4.6): pages only; `list_files` still gives the full picture.
  const sections = (source: string) => (compact ? [] : sectionsIn(source, files).map(line));
  const out = [`- On every page (${LAYOUT_PATH}):`, ...sections(layout)];
  for (const page of manifest.pages) {
    out.push(
      `- Page ${page.path} "${page.title}" (${page.file})${page.inNav ? '' : ' [not in menu]'}:`,
      ...sections(files.get(page.file) ?? ''),
    );
  }
  const others = [...files.keys()].filter(
    (path) =>
      !path.startsWith('src/sections/') && !path.startsWith('src/pages/') && path !== LAYOUT_PATH,
  );
  out.push(
    compact
      ? '- (Sections and other files left out to save space: call list_files to see them.)'
      : `- Other files: ${others.join(', ')}`,
  );
  return out;
}
