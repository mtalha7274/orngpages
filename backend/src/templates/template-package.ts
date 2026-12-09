import {
  caseClash,
  isCodeFilePath,
  isManagedPath,
  LAYOUT_PATH,
  MAX_FILE_BYTES,
  normalizeTemplatePackage,
  SITE_MANIFEST_PATH,
  SiteManifestSchema,
  type SiteTemplateMeta,
  SiteTemplateMetaSchema,
  sectionIdForFile,
  TEMPLATE_MAX_BYTES,
  TEMPLATE_MAX_FILES,
  TEMPLATE_META_FILE,
  THEME_PATH,
  ThemeSchema,
  themeContrastIssues,
} from '@repo/shared';
import type { z } from 'zod';
import type { SiteBuild, SiteBuildService } from '../code/build/site-build.service';
import { personalizeTemplate } from './personalize';

export interface TemplatePackage {
  meta: SiteTemplateMeta;
  /** The site's own files (no `template.json`). */
  files: Map<string, string>;
}

export type CheckedTemplate =
  { ok: true; template: TemplatePackage; build: SiteBuild } | { ok: false; issues: string[] };

const IMG_RE = /<img\b[^>]*>/g;
const SRC_RE = /\bsrc="([^"]+)"/;
/** Stock photos only: the sites' CSP allows them, and nothing belongs to another project. */
const STOCK_RE = /^https:\/\/images\.pexels\.com\/photos\/\d+\//;
const MAX_ISSUES = 30;

function zodIssues(file: string, error: z.ZodError): string[] {
  return error.issues.map(
    (issue) =>
      `${file}: ${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`,
  );
}

function parseJson(files: ReadonlyMap<string, string>, path: string, issues: string[]): unknown {
  const text = files.get(path);
  if (text === undefined) {
    issues.push(`${path} is missing.`);
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    issues.push(`${path} isn't valid JSON.`);
    return undefined;
  }
}

/** The file layout and `template.json`, before anything is built. */
function readPackage(raw: Record<string, string>): TemplatePackage | { issues: string[] } {
  const all = new Map(Object.entries(normalizeTemplatePackage(raw)));
  const issues: string[] = [];
  const metaJson = parseJson(all, TEMPLATE_META_FILE, issues);
  all.delete(TEMPLATE_META_FILE);
  const meta = metaJson === undefined ? null : SiteTemplateMetaSchema.safeParse(metaJson);
  if (meta && !meta.success) {
    issues.push(...zodIssues(TEMPLATE_META_FILE, meta.error));
  }

  const notAllowed = [...all.keys()].filter((path) => !isCodeFilePath(path) || isManagedPath(path));
  if (notAllowed.length > 0) {
    issues.push(
      `Files that can't be part of a site: ${notAllowed.slice(0, 10).join(', ')}${notAllowed.length > 10 ? '…' : ''}. Only site.json, theme.json and .tsx/.ts/.css/.json files under src/ are allowed (no images, no package.json or index.html).`,
    );
  }
  const clash = caseClash(all.keys());
  if (clash) {
    issues.push(`${clash[0]} and ${clash[1]} differ only in letter case.`);
  }
  if (all.size > TEMPLATE_MAX_FILES) {
    issues.push(`It has ${all.size} files; the limit is ${TEMPLATE_MAX_FILES}.`);
  }
  let bytes = 0;
  for (const [path, content] of all) {
    bytes += content.length;
    if (content.length > MAX_FILE_BYTES) {
      issues.push(`${path} is larger than ${MAX_FILE_BYTES / 1000} KB.`);
    }
  }
  if (bytes > TEMPLATE_MAX_BYTES) {
    issues.push(
      `It has ${Math.round(bytes / 1000)} KB of files; the limit is ${TEMPLATE_MAX_BYTES / 1000} KB.`,
    );
  }
  if (!all.has(LAYOUT_PATH)) {
    issues.push(`${LAYOUT_PATH} is missing.`);
  }
  return issues.length > 0 || !meta?.success ? { issues } : { meta: meta.data, files: all };
}

/**
 * docs/TEMPLATES-PLAN.md: everything a template must pass before owners can use it, for an upload in the admin
 * dashboard and for the template test. It builds like any site edit (the build gate), has a lead form, uses only
 * Pexels photos with alt text, has a readable theme, reads the business name with `useSite()`, marks every
 * section's id, and still builds with an owner's name in it. Returns every problem found, for the uploader to fix.
 */
export async function checkTemplatePackage(
  builder: SiteBuildService,
  raw: Record<string, string>,
): Promise<CheckedTemplate> {
  const read = readPackage(raw);
  if ('issues' in read) {
    return { ok: false, issues: read.issues.slice(0, MAX_ISSUES) };
  }
  const { meta, files } = read;
  const issues: string[] = [];

  const manifestJson = parseJson(files, SITE_MANIFEST_PATH, issues);
  const manifest = manifestJson === undefined ? null : SiteManifestSchema.safeParse(manifestJson);
  if (manifest && !manifest.success) {
    issues.push(...zodIssues(SITE_MANIFEST_PATH, manifest.error));
  } else if (manifest?.success && manifest.data.name !== meta.sampleBusinessName) {
    issues.push(
      `site.json's "name" ("${manifest.data.name}") must be template.json's "sampleBusinessName" ("${meta.sampleBusinessName}").`,
    );
  }
  const themeJson = parseJson(files, THEME_PATH, issues);
  const theme = themeJson === undefined ? null : ThemeSchema.safeParse(themeJson);
  if (theme && !theme.success) {
    issues.push(...zodIssues(THEME_PATH, theme.error));
  } else if (theme?.success) {
    issues.push(
      ...themeContrastIssues(theme.data.colors).map(
        (issue) =>
          `theme.json: "${issue.foreground}" text on "${issue.background}" is hard to read (contrast ${issue.ratio.toFixed(1)}, needs 4.5); try ${issue.suggestion} for "${issue.foreground}".`,
      ),
    );
  }

  for (const [path, source] of files) {
    if (path.endsWith('.tsx') && source.includes(meta.sampleBusinessName)) {
      issues.push(
        `${path} spells out "${meta.sampleBusinessName}"; read it with useSite() so the owner's name replaces it.`,
      );
    }
    const id = sectionIdForFile(path);
    if (id !== null && !source.includes(`data-section-id="${id}"`)) {
      issues.push(`${path}: the section's root element needs data-section-id="${id}".`);
    }
  }
  if (!files.get(LAYOUT_PATH)?.includes('useSite')) {
    issues.push(`${LAYOUT_PATH} should show the business name with useSite().`);
  }
  if (issues.length > 0) {
    return { ok: false, issues: issues.slice(0, MAX_ISSUES) };
  }

  const build = await builder.build(files);
  if (!build.ok) {
    return {
      ok: false,
      issues: build.diagnostics
        .map((d) => `${d.file ? `${d.file}${d.line ? `:${d.line}` : ''}: ` : ''}${d.message}`)
        .slice(0, MAX_ISSUES),
    };
  }
  if (build.formKeys.length === 0) {
    issues.push('No <LeadForm> on any page: every template needs a contact form.');
  }
  for (const [path, html] of Object.entries(build.pages)) {
    for (const [tag] of html.matchAll(IMG_RE)) {
      const src = SRC_RE.exec(tag)?.[1] ?? '';
      if (!STOCK_RE.test(src)) {
        issues.push(
          `Page ${path}: image ${src.slice(0, 100)} isn't a Pexels photo (https://images.pexels.com/photos/…).`,
        );
      }
      if (!/\balt="[^"]+"/.test(tag)) {
        issues.push(`Page ${path}: image ${src.slice(0, 100)} has no alt text.`);
      }
    }
  }
  const personalized = await builder.build(personalizeTemplate(files, meta, 'Rosa & Sons Ltd'));
  if (!personalized.ok || !personalized.pages['/']?.includes('Rosa &amp; Sons Ltd')) {
    issues.push("With an owner's business name in site.json, the home page doesn't show it.");
  }
  return issues.length > 0
    ? { ok: false, issues: [...new Set(issues)].slice(0, MAX_ISSUES) }
    : { ok: true, template: { meta, files }, build };
}
