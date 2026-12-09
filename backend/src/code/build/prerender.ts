import type { SiteManifest } from '@repo/shared';
import type { AppRenderData, RecordPageRef } from '@repo/shared/app';
import ivm from 'isolated-vm';

const MEMORY_LIMIT_MB = 128;
const EVAL_TIMEOUT_MS = 2_000;
/** `pages` key of the Layout-only render (`withShell`), whose `<orngpages-slot></orngpages-slot>` takes other content. */
export const SHELL_KEY = '__shell__';

export interface PrerenderOptions {
  mode: 'static' | 'preview';
  year: number;
  formEndpoint?: string;
  turnstileSiteKey?: string;
  /** The site's money (`KitContextValue.currency`). */
  currency?: string;
}

/** DY2.2: the site's data for a render, and its record pages by path. */
export interface PrerenderApp {
  data: AppRenderData;
  recordPages: Record<string, RecordPageRef>;
}

/** J6: one app page rendered as a member sees it (`RenderAs` in the kit's app-client). */
export interface PrerenderAsPage {
  path: string;
  params?: Record<string, string>;
}
export interface PrerenderAs {
  user: { id: string; email: string; role: string } | null;
  collections: Record<string, ({ id: string } & Record<string, unknown>)[]>;
}

export type PrerenderResult =
  { ok: true; pages: Record<string, string> } | { ok: false; path: string | null; message: string };

/**
 * C7.1 / C0.2: renders a site bundle to HTML inside a V8 isolate — no filesystem, network, Node APIs or access to
 * this process, with memory and time limits. Each render gets a fresh context, so one site can never leave state
 * behind for another.
 */
export class Prerenderer {
  private isolate: ivm.Isolate | null = null;
  /** Shared by every render that arrives while the isolate is being set up, so none sees it half-ready. */
  private setup: Promise<{ isolate: ivm.Isolate; vendor: ivm.Script }> | null = null;

  constructor(private readonly vendorSource: () => Promise<string>) {}

  private ready(): Promise<{ isolate: ivm.Isolate; vendor: ivm.Script }> {
    if (!this.setup || !this.isolate || this.isolate.isDisposed) {
      const isolate = new ivm.Isolate({ memoryLimit: MEMORY_LIMIT_MB });
      this.isolate = isolate;
      const setup = this.vendorSource()
        .then((source) => isolate.compileScript(source))
        .then((vendor) => ({ isolate, vendor }));
      this.setup = setup;
      setup.catch(() => {
        if (this.setup === setup) {
          this.setup = null;
        }
      });
    }
    return this.setup;
  }

  /**
   * J6: app pages rendered signed in with `as`'s records (the build check's "real screen"), one after another; the
   * first that throws is the result. Static content (`useQuery`) reads `data`.
   */
  async renderAs(
    js: string,
    manifest: SiteManifest,
    options: PrerenderOptions,
    pages: readonly PrerenderAsPage[],
    as: PrerenderAs,
    data?: AppRenderData,
  ): Promise<PrerenderResult> {
    const { isolate, vendor } = await this.ready();
    const context = await isolate.createContext();
    let currentPath: string | null = null;
    try {
      await vendor.run(context, { timeout: EVAL_TIMEOUT_MS });
      await context.eval(js, { timeout: EVAL_TIMEOUT_MS });
      await context.global.set('__ORNGPAGES_AS__', new ivm.ExternalCopy(as).copyInto());
      if (data) {
        await context.global.set('__ORNGPAGES_DATA__', new ivm.ExternalCopy(data).copyInto());
      }
      const pagesOut: Record<string, string> = {};
      for (const page of pages) {
        currentPath = page.path;
        const call = `__ORNGPAGES_VENDOR__.renderSitePage(__ORNGPAGES_SITE__, { ...${JSON.stringify(
          {
            ...options,
            path: page.path,
            params: page.params,
            manifest,
          },
        )}, as: globalThis.__ORNGPAGES_AS__${data ? ', data: globalThis.__ORNGPAGES_DATA__' : ''} })`;
        // eslint-disable-next-line no-await-in-loop -- pages render one after another in the same context
        const html: unknown = await context.eval(call, { timeout: EVAL_TIMEOUT_MS });
        if (typeof html !== 'string') {
          return { ok: false, path: page.path, message: 'The page did not render to HTML' };
        }
        pagesOut[page.path] = html;
      }
      return { ok: true, pages: pagesOut };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isolate.isDisposed) {
        this.isolate = null;
        this.setup = null;
      }
      return {
        ok: false,
        path: currentPath,
        message: /memory limit/i.test(message)
          ? 'The page used too much memory while rendering'
          : /timed out/i.test(message)
            ? 'The page took too long to render (an endless loop?)'
            : message,
      };
    } finally {
      if (!isolate.isDisposed) {
        context.release();
      }
    }
  }

  async render(
    js: string,
    manifest: SiteManifest,
    options: PrerenderOptions,
    paths?: readonly string[],
    withShell = false,
    app?: PrerenderApp,
  ): Promise<PrerenderResult> {
    const allPaths = paths ?? [
      ...manifest.pages.map((page) => page.path),
      ...Object.keys(app?.recordPages ?? {}),
    ];
    const { isolate, vendor } = await this.ready();
    const context = await isolate.createContext();
    let currentPath: string | null = null;
    try {
      await vendor.run(context, { timeout: EVAL_TIMEOUT_MS });
      await context.eval(js, { timeout: EVAL_TIMEOUT_MS });
      // DY2.2: the data goes in once per render, not once per page. Site code can't name `__ORNGPAGES_` globals.
      const dataArg = app ? ', data: globalThis.__ORNGPAGES_DATA__' : '';
      if (app) {
        await context.global.set('__ORNGPAGES_DATA__', new ivm.ExternalCopy(app.data).copyInto());
      }
      const pages: Record<string, string> = {};
      for (const path of allPaths) {
        currentPath = path;
        const record = app?.recordPages[path];
        const call = `__ORNGPAGES_VENDOR__.renderSitePage(__ORNGPAGES_SITE__, { ...${JSON.stringify(
          {
            ...options,
            path,
            manifest,
            record,
          },
        )}${dataArg} })`;
        // eslint-disable-next-line no-await-in-loop -- pages render one after another in the same context
        const html: unknown = await context.eval(call, { timeout: EVAL_TIMEOUT_MS });
        if (typeof html !== 'string') {
          return { ok: false, path, message: 'The page did not render to HTML' };
        }
        pages[path] = html;
      }
      if (withShell) {
        currentPath = null;
        const shell: unknown = await context.eval(
          `__ORNGPAGES_VENDOR__.renderSiteShell(__ORNGPAGES_SITE__, { ...${JSON.stringify({ ...options, path: '/404', manifest })}${dataArg} })`,
          { timeout: EVAL_TIMEOUT_MS },
        );
        pages[SHELL_KEY] = typeof shell === 'string' ? shell : '';
      }
      return { ok: true, pages };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isolate.isDisposed) {
        this.isolate = null;
        this.setup = null;
      }
      return {
        ok: false,
        path: currentPath,
        message: /memory limit/i.test(message)
          ? 'The page used too much memory while rendering'
          : /timed out/i.test(message)
            ? 'The page took too long to render (an endless loop?)'
            : message,
      };
    } finally {
      if (!isolate.isDisposed) {
        context.release();
      }
    }
  }
}
