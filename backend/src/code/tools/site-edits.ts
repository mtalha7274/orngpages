import {
  type CodeDiagnostic,
  getSectionDefinition,
  pageFileForPath,
  PAGE_PATH_RE,
  SectionSchema,
  type SectionType,
  sectionIdForFile,
  SITE_MANIFEST_PATH,
  type SiteManifest,
  SiteManifestSchema,
  MAX_SITE_PAGES,
} from '@repo/shared';
import { buildFixtureSection } from '@repo/site-components/fixtures';
import type { ProjectEntity } from '../../database/entities';
import { formatCode } from '../convert/format';
import { sectionToComponent } from '../convert/sections-to-code';
import type { FileEdit } from '../code-store.service';

export class SiteEditError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

/** JSX-safe text for generated markup. */
const escape = (value: string) => value.replaceAll(/[{}<>]/g, '');

export const NAVBAR_PATH = 'src/sections/Navbar.tsx';

export function readManifest(files: ReadonlyMap<string, string>): SiteManifest {
  const raw = files.get(SITE_MANIFEST_PATH);
  const parsed = raw ? SiteManifestSchema.safeParse(JSON.parse(raw)) : null;
  if (!parsed?.success) {
    throw new SiteEditError(
      'site.json is missing or invalid.',
      'Fix site.json with read_file/edit_files first.',
    );
  }
  return parsed.data;
}

export function manifestEdit(manifest: SiteManifest): FileEdit {
  return {
    kind: 'write',
    path: SITE_MANIFEST_PATH,
    content: `${JSON.stringify(manifest, null, 2)}\n`,
  };
}

function componentName(path: string): string {
  return /([A-Za-z0-9_]+)\.tsx$/.exec(path)![1]!;
}

/** The name a page imports a component file under (`import Story from '../sections/About'` → Story). */
function importedName(pageSource: string, componentFile: string): string | null {
  const file = componentName(componentFile);
  return (
    new RegExp(`^import (\\w+) from '[./]+(?:[\\w/]*/)?${file}(?:\\.tsx)?';`, 'm').exec(
      pageSource,
    )?.[1] ?? null
  );
}

/** AGENT-QUALITY-PLAN AQ1.5: a name the page doesn't declare yet. An About page is `function About`, so its About
 * section comes in as `AboutSection` (the plain import broke the build: "Import declaration conflicts with local
 * declaration of 'About'", and the model then looped on it). */
function freeName(pageSource: string, wanted: string): string {
  const taken = (name: string) =>
    new RegExp(`\\b(?:function|const|let|var|class|import)\\s+${name}\\b`).test(pageSource);
  if (!taken(wanted)) {
    return wanted;
  }
  for (let index = 1; ; index += 1) {
    const name = index === 1 ? `${wanted}Section` : `${wanted}Section${index}`;
    if (!taken(name)) {
      return name;
    }
  }
}

/** Adds `import X from '../sections/X'` and `<X />` to a page (after `after`'s component, or at the end). */
export function addSectionToPage(
  pageSource: string,
  componentFile: string,
  afterSectionId: string | undefined,
  files: ReadonlyMap<string, string>,
): string {
  const file = componentName(componentFile);
  const name = freeName(pageSource, file);
  const importLine = `import ${name} from '../sections/${file}';`;
  const imports = [...pageSource.matchAll(/^import .*;$/gm)];
  let source = imports.length
    ? `${pageSource.slice(0, imports.at(-1)!.index + imports.at(-1)![0].length)}\n${importLine}${pageSource.slice(imports.at(-1)!.index + imports.at(-1)![0].length)}`
    : `${importLine}\n\n${pageSource}`;
  if (afterSectionId) {
    const afterFile = [...files.keys()].find((path) => sectionIdForFile(path) === afterSectionId);
    const afterName = afterFile
      ? (importedName(source, afterFile) ?? componentName(afterFile))
      : null;
    const tag = afterName ? new RegExp(`^(\\s*)<${afterName}\\s*/>`, 'm').exec(source) : null;
    if (!tag) {
      throw new SiteEditError(
        `Couldn't find the "${afterSectionId}" section on that page.`,
        'Use a section id from list_files, or leave "after" out to add it at the end.',
      );
    }
    const end = tag.index + tag[0].length;
    return `${source.slice(0, end)}\n${tag[1]!.replace(/^\n/, '')}<${name} />${source.slice(end)}`;
  }
  const close = source.lastIndexOf('</>');
  if (close === -1) {
    throw new SiteEditError(
      "This page isn't a simple list of sections, so the new section couldn't be placed automatically.",
      `The section file was prepared; add <${name} /> to the page yourself with edit_files.`,
    );
  }
  source = `${source.slice(0, close)}<${name} />\n${source.slice(close)}`;
  return source;
}

/** Q3.2: every ready-made layout of a section type, filled with this business's details, as code to adapt. */
export async function layoutExamples(
  project: ProjectEntity,
  type: SectionType,
): Promise<{ variant: string; description: string; code: string }[]> {
  const definition = getSectionDefinition(type);
  const examples = await Promise.all(
    Object.entries(definition.variants).map(async ([variant, meta]) => {
      // Each variant's own sample content: the type's default content only fits its first variant. The id is
      // swapped for the slug all through the markup, so it must not look like a class (`hero-editorial`).
      const parsed = SectionSchema.safeParse(
        buildFixtureSection(type, variant, 'typical', { id: `${type}--example-${variant}` }),
      );
      if (!parsed.success) {
        return null;
      }
      const component = await sectionToComponent(
        { theme: project.theme, siteSettings: project.siteSettings, seo: project.seo, assets: {} },
        parsed.data,
        type,
      );
      return {
        variant,
        description: (meta as { aiDescription?: string }).aiDescription ?? variant,
        code: component.content,
      };
    }),
  );
  return examples.filter((example) => example !== null);
}

/** A navbar without links has no menu yet: add the desktop links after the brand and the mobile menu at the end,
 * the same markup the navbar section renders. Unchanged if the markup isn't recognisable. */
function withMenu(navbar: string, item: string): string {
  const brand = /className="brand"[^>]*>[\s\S]*?<\/a>(\s*<\/h1>)?/.exec(navbar);
  const header = navbar.lastIndexOf('</header>');
  const inner = header === -1 ? -1 : navbar.lastIndexOf('</div>', header);
  if (!brand || inner === -1 || inner < brand.index) {
    return navbar;
  }
  const afterBrand = brand.index + brand[0].length;
  const links = `<nav aria-label="Main" className="navbar-links"><ul>${item}</ul></nav>`;
  const menu = `<details className="navbar-menu"><summary><span className="menu-icon" aria-hidden="true" />Menu</summary><nav aria-label="Main menu"><ul>${item}</ul></nav></details>`;
  return `${navbar.slice(0, afterBrand)}${links}${navbar.slice(afterBrand, inner)}${menu}${navbar.slice(inner)}`;
}

function navLinkEdits(
  files: ReadonlyMap<string, string>,
  add: { path: string; label: string } | null,
  removePath?: string,
  rename?: { from: string; to: string },
): FileEdit[] {
  let navbar = files.get(NAVBAR_PATH);
  if (navbar === undefined) {
    return [];
  }
  const original = navbar;
  if (removePath) {
    navbar = navbar.replaceAll(
      new RegExp(
        `\\s*<li>\\s*<a href="${removePath.replaceAll('/', '\\/')}"[^>]*>[\\s\\S]*?<\\/a>\\s*<\\/li>`,
        'g',
      ),
      '',
    );
  }
  if (rename) {
    navbar = navbar.replaceAll(`href="${rename.from}"`, `href="${rename.to}"`);
  }
  if (add && !navbar.includes(`href="${add.path}"`)) {
    const item = `<li><a href="${add.path}">${escape(add.label)}</a></li>`;
    navbar = navbar.includes('</ul>')
      ? navbar.replaceAll(/(\s*)<\/ul>/g, (_, space: string) => `${space}  ${item}${space}</ul>`)
      : withMenu(navbar, item);
  }
  return navbar === original ? [] : [{ kind: 'write', path: NAVBAR_PATH, content: navbar }];
}

export async function addPageEdits(
  files: ReadonlyMap<string, string>,
  input: { path: string; title: string; description?: string; navLabel?: string; inNav?: boolean },
): Promise<{ edits: FileEdit[]; file: string; linkedInMenu: boolean }> {
  if (!PAGE_PATH_RE.test(input.path) || input.path === '/') {
    throw new SiteEditError(
      `"${input.path}" isn't a valid page address.`,
      'Use lowercase words joined by dashes, starting with a slash, like /services or /about-us.',
    );
  }
  const manifest = readManifest(files);
  if (manifest.pages.some((page) => page.path === input.path)) {
    throw new SiteEditError(`There's already a page at ${input.path}.`);
  }
  if (manifest.pages.length >= MAX_SITE_PAGES) {
    throw new SiteEditError(`A site can have up to ${MAX_SITE_PAGES} pages.`);
  }
  const file = pageFileForPath(input.path);
  if (files.has(file)) {
    throw new SiteEditError(`${file} already exists.`, 'Pick a different page address.');
  }
  const name = componentName(file);
  const source = await formatCode(
    `export default function ${name}() {
  return (
    <>
      <section className="section">
        <div className="container-narrow stack">
          <h1>${escape(input.title)}</h1>
          ${input.description ? `<p className="lead">${escape(input.description)}</p>` : ''}
        </div>
      </section>
    </>
  );
}
`,
    file,
  );
  const inNav = input.inNav ?? true;
  const label = input.navLabel ?? input.title;
  manifest.pages.push({
    path: input.path,
    file,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    inNav,
    ...(input.navLabel ? { navLabel: input.navLabel } : {}),
  });
  const nav = inNav ? navLinkEdits(files, { path: input.path, label }) : [];
  for (const edit of nav) {
    if (edit.kind === 'write') {
      // eslint-disable-next-line no-await-in-loop -- at most one navbar file
      edit.content = await formatCode(edit.content, edit.path);
    }
  }
  return {
    file,
    linkedInMenu: nav.length > 0,
    edits: [{ kind: 'write', path: file, content: source }, manifestEdit(manifest), ...nav],
  };
}

export function removePageEdits(files: ReadonlyMap<string, string>, path: string): FileEdit[] {
  if (path === '/') {
    throw new SiteEditError("The home page can't be removed.");
  }
  const manifest = readManifest(files);
  const page = manifest.pages.find((entry) => entry.path === path);
  if (!page) {
    throw new SiteEditError(`There's no page at ${path}.`);
  }
  manifest.pages = manifest.pages.filter((entry) => entry.path !== path);
  return [
    { kind: 'delete', path: page.file },
    manifestEdit(manifest),
    ...navLinkEdits(files, null, path),
  ];
}

export function updatePageSettingsEdits(
  files: ReadonlyMap<string, string>,
  input: {
    path: string;
    newPath?: string;
    title?: string;
    description?: string;
    ogImage?: string;
    navLabel?: string;
    inNav?: boolean;
  },
): FileEdit[] {
  const manifest = readManifest(files);
  const page = manifest.pages.find((entry) => entry.path === input.path);
  if (!page) {
    throw new SiteEditError(`There's no page at ${input.path}.`);
  }
  if (input.newPath !== undefined && input.newPath !== input.path) {
    if (input.path === '/' || !PAGE_PATH_RE.test(input.newPath)) {
      throw new SiteEditError(
        `Can't move ${input.path} to "${input.newPath}".`,
        'The home page stays at /; other pages use paths like /services.',
      );
    }
    if (manifest.pages.some((entry) => entry.path === input.newPath)) {
      throw new SiteEditError(`There's already a page at ${input.newPath}.`);
    }
  }
  const { path: oldPath } = page;
  Object.assign(page, {
    ...(input.newPath ? { path: input.newPath } : {}),
    ...(input.title ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.ogImage ? { ogImage: input.ogImage } : {}),
    ...(input.navLabel ? { navLabel: input.navLabel } : {}),
    ...(input.inNav !== undefined ? { inNav: input.inNav } : {}),
  });
  const nav =
    input.inNav === false
      ? navLinkEdits(files, null, oldPath)
      : input.inNav === true
        ? navLinkEdits(files, { path: page.path, label: page.navLabel ?? page.title })
        : input.newPath
          ? navLinkEdits(files, null, undefined, { from: oldPath, to: input.newPath })
          : [];
  return [manifestEdit(manifest), ...nav];
}

export function formatDiagnostics(diagnostics: CodeDiagnostic[]): string[] {
  return diagnostics
    .slice(0, 20)
    .map(
      (d) =>
        `${d.file ?? 'site'}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}: ${d.message}`,
    );
}
