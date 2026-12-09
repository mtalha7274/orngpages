import { UI_COMPONENT_FILES } from '../ui-components';
import {
  LAYOUT_PATH,
  type RenderAsset,
  SERVICE_ICONS,
  SITE_MANIFEST_PATH,
  type Section,
  type Seo,
  type SiteManifest,
  type SiteSettings,
  SOCIAL_NETWORKS,
  STYLES_PATH,
  type Theme,
  THEME_PATH,
} from '@repo/shared';
import { SiteRenderer } from '@repo/site-components';
import { Icon, SocialIcon } from '@repo/site-components/kit';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatCode } from './format';
import {
  attr,
  childElements,
  findElement,
  type HtmlElement,
  nodesToJsx,
  parseHtml,
} from './html-to-jsx';

export interface SectionsSnapshot {
  theme: Theme;
  siteSettings: SiteSettings;
  seo: Partial<Seo>;
  sections: readonly Section[];
  assets: Readonly<Record<string, RenderAsset>>;
}

export type CodeFiles = Record<string, string>;

const LEADING_TYPES = new Set(['announcement-bar', 'navbar']);

function pascal(slug: string): string {
  return slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function classTokens(element: HtmlElement): string[] {
  return (attr(element, 'class') ?? '').split(/\s+/).filter(Boolean);
}

/** `lucide-<name>` class → service icon name, learned by rendering each icon once. */
const SERVICE_ICON_BY_CLASS: ReadonlyMap<string, string> = new Map(
  SERVICE_ICONS.map((name) => {
    const markup = renderToStaticMarkup(createElement(Icon, { name }));
    const lucideClass = /class="lucide (lucide-[a-z0-9-]+)/.exec(markup)?.[1] ?? '';
    return [lucideClass, name];
  }),
);

/** Social icon `<path d>` (or the globe fallback's class) → network. */
const SOCIAL_BY_SIGNATURE: ReadonlyMap<string, string> = new Map(
  SOCIAL_NETWORKS.map((network) => {
    const markup = renderToStaticMarkup(createElement(SocialIcon, { network }));
    const signature = /<path d="([^"]+)"/.exec(markup)?.[1] ?? 'lucide-globe';
    return [markup.includes('lucide-globe') ? 'lucide-globe' : signature, network];
  }),
);

function extraClass(tokens: string[], drop: (token: string) => boolean): string {
  const rest = tokens.filter((token) => !drop(token));
  return rest.length > 0 ? ` className="${rest.join(' ')}"` : '';
}

function jsxString(value: string): string {
  return /["\\{}]/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`;
}

/** Swaps rendered markup back for kit components: the lead form and icons. */
function kitReplacer(element: HtmlElement): string | null {
  if (element.tagName === 'form' && attr(element, 'data-contact-form') !== undefined) {
    return leadFormJsx(element);
  }
  if (element.tagName !== 'svg') {
    return null;
  }
  const tokens = classTokens(element);
  const lucide = tokens.find((token) => token.startsWith('lucide-'));
  if (lucide && SERVICE_ICON_BY_CLASS.has(lucide)) {
    const name = SERVICE_ICON_BY_CLASS.get(lucide)!;
    return `<Icon name="${name}"${extraClass(tokens, (token) => token === 'lucide' || token.startsWith('lucide-') || token === 'icon')} />`;
  }
  const path = findElement(element.childNodes, (child) => child.tagName === 'path');
  const signature = lucide === 'lucide-globe' ? 'lucide-globe' : path ? attr(path, 'd') : undefined;
  const network = signature ? SOCIAL_BY_SIGNATURE.get(signature) : undefined;
  if (network) {
    return `<SocialIcon network="${network}"${extraClass(tokens, (token) => token === 'lucide' || token.startsWith('lucide-') || token === 'icon')} />`;
  }
  return null;
}

function leadFormJsx(form: HtmlElement): string {
  const input = (name: string) =>
    findElement(form.childNodes, (el) => attr(el, 'name') === name && el.tagName !== 'div');
  const formKey = attr(input('formKey')!, 'value') ?? 'contact';
  const phone = input('phone');
  const message = input('message');
  const button = findElement(form.childNodes, (el) => el.tagName === 'button');
  const submitLabel = button ? nodesToText(button) : 'Send message';
  const consent = findElement(form.childNodes, (el) => classTokens(el).includes('form-consent'));
  const props = [
    `formKey=${jsxString(formKey)}`,
    `submitLabel=${jsxString(submitLabel)}`,
    `successMessage=${jsxString(attr(form, 'data-success-message') ?? "Thanks! We'll be in touch soon.")}`,
    `phone="${!phone ? 'hidden' : attr(phone, 'required') === undefined ? 'optional' : 'required'}"`,
    `message="${message && attr(message, 'required') !== undefined ? 'required' : 'optional'}"`,
  ];
  if (consent) {
    props.push(`consentText=${jsxString(nodesToText(consent))}`);
  }
  return `<LeadForm ${props.join(' ')} />`;
}

function nodesToText(element: HtmlElement): string {
  return element.childNodes
    .map((node) =>
      node.nodeName === '#text'
        ? (node as unknown as { value: string }).value
        : 'tagName' in node
          ? nodesToText(node)
          : '',
    )
    .join('');
}

function componentFile(name: string, jsx: string): string {
  const imports: string[] = [];
  if (jsx.includes('<LeadForm')) {
    imports.push('LeadForm');
  }
  if (jsx.includes('<Icon ')) {
    imports.push('Icon');
  }
  if (jsx.includes('<SocialIcon ')) {
    imports.push('SocialIcon');
  }
  const header =
    imports.length > 0 ? `import { ${imports.join(', ')} } from '@orngpages/site-kit';\n\n` : '';
  return `${header}export default function ${name}() {\n  return (${jsx});\n}\n`;
}

/** Stable, readable section ids: `hero`, `services`, `services-2`… (also the file names). */
function sectionSlugs(sections: readonly Section[]): Map<string, string> {
  const counts = new Map<string, number>();
  const slugs = new Map<string, string>();
  for (const section of sections) {
    const count = (counts.get(section.type) ?? 0) + 1;
    counts.set(section.type, count);
    slugs.set(section.id, count === 1 ? section.type : `${section.type}-${count}`);
  }
  return slugs;
}

function pageTitle({ seo, siteSettings }: SectionsSnapshot): string {
  return (
    seo.title ??
    (siteSettings.tagline
      ? `${siteSettings.businessName} | ${siteSettings.tagline}`
      : siteSettings.businessName)
  );
}

function pageDescription({ seo, siteSettings }: SectionsSnapshot): string {
  return (
    seo.description ??
    siteSettings.tagline ??
    `${siteSettings.businessName}${siteSettings.serviceArea ? ` serving ${siteSettings.serviceArea}` : ''}.`
  );
}

interface ConvertedSection {
  slug: string;
  name: string;
  path: string;
  content: string;
}

/** Renders sections exactly as the section-era renderer did, then turns each one into its own component.
 * `preview` keeps a photo the snapshot has no asset for as an empty image spot (`image-missing`) instead of
 * dropping it; the lead form is swapped for `<LeadForm>` either way. */
async function convertSections(
  snapshot: SectionsSnapshot,
  sections: readonly Section[],
  slugs: Map<string, string>,
  year: number,
  mode: 'static' | 'preview' = 'static',
): Promise<ConvertedSection[]> {
  let html = renderToStaticMarkup(
    createElement(SiteRenderer, {
      mode,
      theme: snapshot.theme,
      siteSettings: snapshot.siteSettings,
      sections,
      assets: snapshot.assets,
      includeThemeStyle: false,
      year,
    }),
  );
  for (const [id, slug] of slugs) {
    html = html.replaceAll(id, slug);
  }
  const root = findElement(parseHtml(html), (el) => classTokens(el).includes('site'));
  if (!root) {
    throw new Error('Rendered page has no .site root');
  }
  const main = childElements(root).find((el) => el.tagName === 'main');
  const sectionElements = [
    ...childElements(root).filter((el) => attr(el, 'data-section-id') !== undefined),
    ...(main ? childElements(main).filter((el) => attr(el, 'data-section-id') !== undefined) : []),
  ];
  const usedNames = new Set<string>();
  return Promise.all(
    sectionElements.map(async (element) => {
      const slug = attr(element, 'data-section-id')!;
      let name = pascal(slug);
      while (usedNames.has(name)) {
        name = `${name}X`;
      }
      usedNames.add(name);
      const path = `src/sections/${name}.tsx`;
      const content = await formatCode(
        componentFile(name, nodesToJsx([element], kitReplacer)),
        path,
      );
      return { slug, name, path, content };
    }),
  );
}

/** A section whose stored content no longer renders (old or hand-edited data) is left out rather than failing the
 * whole conversion; the rest of the site still becomes code. */
function renderable(snapshot: SectionsSnapshot, section: Section): boolean {
  try {
    renderToStaticMarkup(
      createElement(SiteRenderer, {
        mode: 'static',
        theme: snapshot.theme,
        siteSettings: snapshot.siteSettings,
        sections: [section],
        assets: snapshot.assets,
        includeThemeStyle: false,
      }),
    );
    return true;
  } catch (error) {
    skippedSections.push({ id: section.id, type: section.type, message: String(error) });
    return false;
  }
}

/** Sections the last conversions had to skip, drained by the caller for logging. */
export const skippedSections: { id: string; type: string; message: string }[] = [];

/** C4.1: a section-era site as a code site (Layout + one Home page + one file per section). */
/** The starter's `src/styles.css`: Tailwind, plus room for the few styles classes can't express. */
export const STARTER_STYLES = `@import "tailwindcss";

/* Style with Tailwind classes in the components. The theme (theme.json) is available as
   bg-background, text-foreground, bg-primary, text-primary-foreground, bg-card, bg-muted,
   text-muted-foreground, border-border, font-heading, font-body and rounded-lg. Add CSS here
   only for what classes can't do. */
`;

export async function sectionsToCode(
  snapshot: SectionsSnapshot,
  year = new Date().getUTCFullYear(),
): Promise<CodeFiles> {
  const visible = snapshot.sections
    .filter((section) => section.isVisible && renderable(snapshot, section))
    .toSorted((a, b) => a.order - b.order);
  const slugs = sectionSlugs(visible);
  const converted = await convertSections(snapshot, visible, slugs, year);
  const byslug = new Map(converted.map((section) => [section.slug, section]));

  const leading = visible.filter((section, index) =>
    visible.slice(0, index + 1).every((s) => LEADING_TYPES.has(s.type)),
  );
  const last = visible.at(-1);
  const footer: Section[] = last?.type === 'footer' ? [last] : [];
  const mainSections = visible.filter(
    (section) => !leading.includes(section) && !footer.includes(section),
  );
  const pick = (list: readonly Section[]) =>
    list.map((section) => byslug.get(slugs.get(section.id)!)).filter((s) => s !== undefined);

  const layoutSections = [...pick(leading), ...pick(footer)];
  // The header and footer show on every page, so their in-page links must point at the home page's sections.
  for (const section of layoutSections) {
    section.content = section.content.replaceAll('href="#s-', 'href="/#s-');
  }
  const layout = await formatCode(
    `import type { ReactNode } from 'react';
${layoutSections.map((s) => `import ${s.name} from './sections/${s.name}';`).join('\n')}

/** Shared by every page: the header, the page's content, and the footer. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div id="top" className="site">
      <a className="skip-link" href="#main">Skip to content</a>
      ${pick(leading)
        .map((s) => `<${s.name} />`)
        .join('\n')}
      <main id="main" tabIndex={-1}>{children}</main>
      ${pick(footer)
        .map((s) => `<${s.name} />`)
        .join('\n')}
    </div>
  );
}
`,
    LAYOUT_PATH,
  );
  const pageSections = pick(mainSections);
  const home = await formatCode(
    `${pageSections.map((s) => `import ${s.name} from '../sections/${s.name}';`).join('\n')}

export default function Home() {
  return (
    <>
      ${pageSections.map((s) => `<${s.name} />`).join('\n')}
    </>
  );
}
`,
    'src/pages/Home.tsx',
  );

  const manifest: SiteManifest = {
    name: snapshot.siteSettings.businessName,
    locale: 'en',
    pages: [
      {
        path: '/',
        file: 'src/pages/Home.tsx',
        title: pageTitle(snapshot),
        description: pageDescription(snapshot),
        inNav: true,
        navLabel: 'Home',
      },
    ],
  };

  const files: CodeFiles = {
    [SITE_MANIFEST_PATH]: `${JSON.stringify(manifest, null, 2)}\n`,
    [THEME_PATH]: `${JSON.stringify(snapshot.theme, null, 2)}\n`,
    // BUILDER-QUALITY-PLAN BQ3.1/BQ3.3: new projects are styled with Tailwind (the theme is its tokens: bg-primary…)
    // and start with shadcn/ui-style components in src/components/ui.
    [STYLES_PATH]: STARTER_STYLES,
    ...UI_COMPONENT_FILES,
    [LAYOUT_PATH]: layout,
    'src/pages/Home.tsx': home,
  };
  for (const section of converted) {
    files[section.path] = section.content;
  }
  return files;
}

/** C5 `insert_section` / Q3.2 `layout_examples`: one library section as a standalone component file (content is a
 * starting point). Photos without an asset stay as empty image spots, so the layout keeps its photo slots. */
export async function sectionToComponent(
  snapshot: Omit<SectionsSnapshot, 'sections'>,
  section: Section,
  slug: string,
): Promise<{ name: string; content: string }> {
  const [converted] = await convertSections(
    { ...snapshot, sections: [section] },
    [section],
    new Map([[section.id, slug]]),
    new Date().getUTCFullYear(),
    'preview',
  );
  if (!converted) {
    throw new Error('The section did not render');
  }
  return { name: converted.name, content: converted.content };
}
