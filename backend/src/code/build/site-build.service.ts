import { createHash } from 'node:crypto';
import type { CodeDiagnostic, SiteManifest, Theme } from '@repo/shared';
import { type AppDefinition, sampleRenderData } from '@repo/shared/app';
import { googleFontsUrl, themeToCss } from '@repo/site-components';
import { SITE_CSS } from '@repo/site-components/server';
import {
  KIT_COMPAT_CSS,
  MOTION_CSS,
  INTERACTIVE_CSS,
  TEXT_FIT_CSS,
  tailwindCss,
  usesTailwind,
} from './tailwind';
import { Injectable } from '@nestjs/common';
import {
  kitCssBeside,
  ORIGINAL_CSS_DIR,
  originalClassNames,
  usesOriginalCss,
} from './original-css';
import { type PrerenderApp, Prerenderer, type PrerenderOptions } from './prerender';
import { buildInputs } from '../scaffold';
import { appValueWarnings } from '../app-values';
import { appDataCheck, appDataCrash } from './app-data-check';
import { bundleSite } from './site-bundler';
import { typeCheckSite } from './type-check';
import { loadVendorBundles } from './vendor';

export interface SiteBuild {
  ok: boolean;
  diagnostics: CodeDiagnostic[];
  /** BUILD-REVIEW J2: problems that don't stop the site running (type mismatches, an unknown CSS variable). They never
   * fail `ok`; a model's save lists them for the finish pass. */
  warnings: CodeDiagnostic[];
  manifest: SiteManifest | null;
  theme: Theme | null;
  /** DYNAMIC-SITES-PLAN DY1.1: the app definition, published with the deployment. */
  app: AppDefinition | null;
  /** DY1.6: the access report in plain words, shown to the owner when it changes. */
  accessReport: string | null;
  js: string;
  /** Everything the page needs: kit base styles, theme variables and the site's own CSS. */
  css: string;
  fontsUrl: string;
  /** Static HTML per page path (the render check every edit must pass). */
  pages: Record<string, string>;
  /** Form keys of every `<LeadForm>` on any page (publish gate C3.4, form ingestion). */
  formKeys: string[];
}

const CACHE_SIZE = 64;
const FORM_KEY_RE = /<input type="hidden" name="formKey" value="([^"]*)"/g;

function cacheKey(files: ReadonlyMap<string, string>, options: PrerenderOptions): string {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(options));
  for (const path of [...files.keys()].toSorted()) {
    hash.update(path).update('\0').update(files.get(path)!).update('\0');
  }
  return hash.digest('hex');
}

const VAR_USE_RE = /var\(\s*(--[\w-]+)/g;
const VAR_DECLARE_RE = /(?:^|[\s{;'"])(--[\w-]+)['"]?\s*:/g;

/** A `var(--x)` nobody defines silently renders nothing (an invisible colour change), so it's an error with the
 * real names listed. Theme colours are the usual intent. */
function unknownCssVariables(files: ReadonlyMap<string, string>, css: string): CodeDiagnostic[] {
  const declared = new Set<string>();
  for (const source of [css, ...files.values()]) {
    for (const match of source.matchAll(VAR_DECLARE_RE)) {
      declared.add(match[1]!);
    }
  }
  const themeVars = [...declared].filter(
    (name) => name.startsWith('--c-') || name.startsWith('--font-'),
  );
  const diagnostics: CodeDiagnostic[] = [];
  for (const [path, source] of files) {
    // CN6.3: a clone's own CSS is kept as it was; a variable it never defined was already empty on the source.
    if (!/\.(tsx?|css)$/.test(path) || path.startsWith(`${ORIGINAL_CSS_DIR}/`)) {
      continue;
    }
    for (const match of source.matchAll(VAR_USE_RE)) {
      if (!declared.has(match[1]!)) {
        diagnostics.push({
          file: path,
          line: source.slice(0, match.index).split('\n').length,
          column: null,
          message: `${match[1]} is not a defined CSS variable. Use a real colour (e.g. #dbeafe) or one of: ${themeVars.join(', ')}`,
        });
      }
    }
  }
  return diagnostics;
}

/** C3: bundle + type check + sandboxed render of a site's files. A build that fails to bundle or render any page is never
 * saved (non-negotiable #1). Results are cached by content, so preview and re-publishes are cheap. */
/** Diagnostics from several checks, once each: a missing import shows up in both the bundler and the type check. */
function mergeDiagnostics(...groups: CodeDiagnostic[][]): CodeDiagnostic[] {
  const seen = new Set<string>();
  const merged: CodeDiagnostic[] = [];
  for (const diagnostic of groups.flat()) {
    const missing = /Can't find "([^"]+)"|Cannot find module '([^']+)'/.exec(diagnostic.message);
    // The bundler writes `/src/…`, the type check `src/…`.
    const file = (diagnostic.file ?? '').replace(/^\//, '');
    const key = missing
      ? `${file}:missing:${missing[1] ?? missing[2]}`
      : `${file}:${diagnostic.line ?? ''}:${diagnostic.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(diagnostic);
    }
  }
  return merged;
}

const KIT_CSS = `${SITE_CSS}${KIT_COMPAT_CSS}${TEXT_FIT_CSS}${MOTION_CSS}${INTERACTIVE_CSS}`;
/** CN6.3: the kit's CSS beside a site's own, per set of the site's classes (they change only with its CSS). */
const keptKitCss = new Map<string, string>();

/** The kit's CSS for a Tailwind site; a site keeping its own CSS gets only the part that can't touch its markup. */
function kitCss(files: ReadonlyMap<string, string>): string {
  if (!usesOriginalCss(files)) {
    return KIT_CSS;
  }
  const classes = originalClassNames(files);
  const id = createHash('sha256')
    .update([...classes].toSorted().join(' '))
    .digest('hex');
  let css = keptKitCss.get(id);
  if (css === undefined) {
    css = kitCssBeside(KIT_CSS, classes);
    keptKitCss.set(id, css);
    if (keptKitCss.size > CACHE_SIZE) keptKitCss.delete(keptKitCss.keys().next().value!);
  }
  return css;
}

@Injectable()
export class SiteBuildService {
  private readonly prerenderer = new Prerenderer(async () => (await loadVendorBundles()).server);
  private readonly cache = new Map<string, Promise<SiteBuild>>();

  build(
    files: ReadonlyMap<string, string>,
    options: PrerenderOptions = { mode: 'static', year: new Date().getUTCFullYear() },
  ): Promise<SiteBuild> {
    const key = cacheKey(files, options);
    let build = this.cache.get(key);
    if (!build) {
      build = this.run(files, options);
      this.cache.set(key, build);
      if (this.cache.size > CACHE_SIZE) {
        this.cache.delete(this.cache.keys().next().value!);
      }
    }
    return build;
  }

  /**
   * The build's own pages rendered with the site's real records instead of the build gate's stand-ins, for what is
   * looked at (the visual check, screenshots). The golden runs (2026-10-23) reviewed shop pages full of "sample" cards
   * with no photo, and the AI hid real products to "fix" them. The build as it was when this render fails.
   */
  async withData(build: SiteBuild, app: PrerenderApp | undefined): Promise<SiteBuild> {
    if (!build.ok || !build.manifest || !app) {
      return build;
    }
    const result = await this.prerenderer.render(
      build.js,
      build.manifest,
      { mode: 'static', year: new Date().getUTCFullYear() },
      Object.keys(build.pages),
      false,
      app,
    );
    return result.ok ? { ...build, pages: { ...build.pages, ...result.pages } } : build;
  }

  /** Publishing: every page plus the Layout shell (404 / thank-you), rendered fresh (not cached). */
  async renderForPublish(
    js: string,
    manifest: SiteManifest,
    options: PrerenderOptions,
    app?: PrerenderApp,
  ): Promise<Record<string, string>> {
    const result = await this.prerenderer.render(js, manifest, options, undefined, true, app);
    if (!result.ok) {
      throw new Error(
        `The site failed to render${result.path ? ` ${result.path}` : ''}: ${result.message}`,
      );
    }
    return result.pages;
  }

  vendor(interactive = false) {
    return loadVendorBundles(interactive);
  }

  private async run(
    files: ReadonlyMap<string, string>,
    options: PrerenderOptions,
  ): Promise<SiteBuild> {
    const [bundled, tailwind] = await Promise.all([
      bundleSite(files),
      usesTailwind(files) ? tailwindCss(files) : null,
    ]);
    // BQ3.1: Tailwind's compile errors (an unknown class in `@apply`, a remote `@import`) fail the build like any other.
    const bundle =
      tailwind && tailwind.diagnostics.length > 0
        ? { ...bundled, ok: false, diagnostics: [...bundled.diagnostics, ...tailwind.diagnostics] }
        : bundled;
    const fontsUrl = bundle.theme ? googleFontsUrl(bundle.theme) : '';
    // A Tailwind site: its compiled CSS, the theme, then the kit's CSS in the `components` layer, so utilities win.
    const css = !bundle.theme
      ? ''
      : tailwind
        ? `${tailwind.css}${themeToCss(bundle.theme)}@layer components{${kitCss(files)}}${bundle.css}`
        : `${SITE_CSS}${themeToCss(bundle.theme)}${bundle.css}`;
    // J2: an unknown CSS variable renders, just without that colour, so it's a warning, not a refusal.
    const inputs = buildInputs(files);
    const unknownVars = bundle.theme ? unknownCssVariables(inputs, css) : [];
    const base = { ...bundle, css, fontsUrl, pages: {}, formKeys: [], warnings: unknownVars };
    // CHAT-RELIABILITY-PLAN: every problem in one report. Stopping at the first failing stage taught the model one
    // error per attempt, and each attempt rewrote the whole batch.
    if (!bundle.ok || !bundle.manifest) {
      const types = await typeCheckSite(inputs);
      return {
        ...base,
        ok: false,
        diagnostics: mergeDiagnostics(bundle.diagnostics, types.errors),
        warnings: [...unknownVars, ...types.warnings],
      };
    }
    // DY2.2: record pages and data hooks are checked against sample records on every edit (no database needed).
    const sample = bundle.app?.schema
      ? sampleRenderData(bundle.app.schema, bundle.app.settings)
      : null;
    const [rendered, types] = await Promise.all([
      this.prerenderer.render(
        bundle.js,
        bundle.manifest,
        options,
        undefined,
        false,
        sample ?? undefined,
      ),
      typeCheckSite(inputs, bundle.app?.schema ?? null),
    ]);
    // BUILD-REVIEW: values the API refuses that the types let through (a select's wrong value, a relation set to a name).
    const warnings = [
      ...unknownVars,
      ...types.warnings,
      ...appValueWarnings(inputs, bundle.app?.schema),
    ];
    if (types.errors.length > 0) {
      return {
        ...base,
        ok: false,
        diagnostics: [...bundle.diagnostics, ...types.errors],
        warnings,
      };
    }
    if (!rendered.ok) {
      const recordPage = rendered.path ? sample?.recordPages[rendered.path] : undefined;
      const page = rendered.path
        ? bundle.manifest.pages.find((entry) => entry.path === rendered.path)
        : undefined;
      const recordFile = recordPage
        ? bundle.app?.schema?.collections[recordPage.collection]?.pages?.file
        : undefined;
      const file = page?.file ?? recordFile ?? null;
      return {
        ...base,
        ok: false,
        diagnostics: [
          ...bundle.diagnostics,
          {
            file,
            line: null,
            column: null,
            message: recordPage
              ? `The ${recordPage.pattern} page crashed while rendering a sample ${recordPage.collection} record: ${rendered.message}`
              : `${rendered.path ? `Page ${rendered.path} crashed while rendering: ` : ''}${rendered.message}`,
          },
          // J2: a crash usually comes from a value the types already doubted (a field the record lacks).
          ...warnings.filter((warning) => file && warning.file === file).slice(0, 5),
        ],
        warnings,
      };
    }
    // BUILD-REVIEW J6: app pages as a signed-in member sees them, with the sample rows and with empty lists.
    const check = appDataCheck(bundle.manifest, bundle.app, inputs);
    if (check) {
      for (const which of ['seeded', 'empty'] as const) {
        // eslint-disable-next-line no-await-in-loop -- two renders, the second only when the first passed
        const result = await this.prerenderer.renderAs(
          bundle.js,
          bundle.manifest,
          options,
          check.pages,
          check[which].as,
          check[which].data,
        );
        if (result.ok) {
          continue;
        }
        const crash = appDataCrash(
          bundle.manifest,
          result.path,
          result.message,
          which,
          check.standIn,
        );
        if (crash.fatal) {
          return {
            ...base,
            ok: false,
            diagnostics: [
              ...bundle.diagnostics,
              crash.diagnostic,
              ...warnings
                .filter((warning) => warning.file && warning.file === crash.diagnostic.file)
                .slice(0, 5),
            ],
            warnings,
          };
        }
        warnings.push(crash.diagnostic);
        break;
      }
    }
    // Record pages rendered with sample data were only a check; the result lists the site's own pages.
    const pages = Object.fromEntries(
      Object.entries(rendered.pages).filter(([path]) => !sample?.recordPages[path]),
    );
    const formKeys = new Set<string>();
    for (const html of Object.values(pages)) {
      for (const match of html.matchAll(FORM_KEY_RE)) {
        formKeys.add(match[1]!);
      }
    }
    return { ...base, pages, formKeys: [...formKeys], warnings };
  }
}
