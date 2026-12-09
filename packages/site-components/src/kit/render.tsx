import type { SiteManifest } from '@repo/shared';
import type { ComponentType, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RenderMode } from '../context';
import { setRenderAs, type RenderAs } from './app-client';
import { KitContext, type KitAppData, type KitRecord } from './context';
import { setPageMoney } from './money';
import { withSourceStamps } from './jsx-dev-runtime';

/** What a built site bundle exposes (`globalThis.__ORNGPAGES_SITE__`). */
export interface SiteBundle {
  Layout: ComponentType<{ children: ReactNode }>;
  pages: Record<string, ComponentType>;
  /** DY2.2: one component per record page pattern (`/shop/:slug`), from `app/schema.json`. */
  recordPages?: Record<string, ComponentType>;
}

export interface RenderPageOptions {
  path: string;
  manifest: SiteManifest;
  mode: RenderMode;
  year: number;
  formEndpoint?: string;
  turnstileSiteKey?: string;
  /** DY2.2: the site's public data, when it has an app. */
  data?: KitAppData;
  /** The site's money (`KitContextValue.currency`). */
  currency?: string;
  /** DY2.2: set when `path` is a record's page. */
  record?: { pattern: string; collection: string; record: KitRecord };
  /** J6, the build check only: render an app page as this member sees it with these records (signed-in pages too). */
  as?: RenderAs;
  /** A route page's parameters (`/chat/:matchId`), for the J6 check. */
  params?: Record<string, string>;
}

function contextValue(options: RenderPageOptions) {
  // `formatMoney(amount)` in the page's own code reads the site's currency (renders are synchronous).
  setPageMoney(options.currency ?? options.data?.currency, options.manifest.locale);
  return {
    mode: options.mode,
    path: options.path,
    manifest: options.manifest,
    year: options.year,
    formEndpoint: options.formEndpoint ?? '/_forms/contact',
    turnstileSiteKey: options.turnstileSiteKey,
    data: options.data,
    ...(options.currency ? { currency: options.currency } : {}),
    ...(options.params ? { params: options.params } : {}),
    record: options.record
      ? { collection: options.record.collection, record: options.record.record }
      : undefined,
  };
}

/** Renders one page of a code site to static HTML: `<Layout><Page /></Layout>`. */
export function renderSitePage(bundle: SiteBundle, options: RenderPageOptions): string {
  const Page = options.record
    ? bundle.recordPages?.[options.record.pattern]
    : bundle.pages[options.path];
  if (!Page) {
    throw new Error(`There is no page at ${options.path}`);
  }
  const definition = options.manifest.pages.find((p) => p.path === options.path);
  const { Layout } = bundle;
  if (options.as) {
    // J6: the screen itself, with the data a member has, so a crash on real records shows up in the check.
    setRenderAs(options.as);
    try {
      return renderToStaticMarkup(
        <KitContext value={contextValue(options)}>
          <Layout>
            <Page />
          </Layout>
        </KitContext>,
      );
    } finally {
      setRenderAs(null);
    }
  }
  if (definition?.render === 'app' && definition.access && definition.access !== 'public') {
    // CLEAN-APPS-PLAN CL2.2: a private page's content is never in the HTML. Its shell is the site's own header and
    // footer around an empty page, which the app fills once it knows who is signed in: no bare "Sign in to
    // continue." flash on every load.
    const empty = '<div data-section-id="app-private-shell" aria-busy="true"></div>';
    try {
      return renderToStaticMarkup(
        <KitContext value={contextValue(options)}>
          <Layout>
            <div data-section-id="app-private-shell" aria-busy="true" />
          </Layout>
        </KitContext>,
      );
    } catch {
      return empty;
    }
  }
  // Only the preview marks where each element was written (edit mode); published HTML stays clean.
  return withSourceStamps(options.mode === 'preview', () =>
    renderToStaticMarkup(
      <KitContext value={contextValue(options)}>
        <Layout>
          <Page />
        </Layout>
      </KitContext>,
    ),
  );
}

/** Placeholder the shell's `<main>` content is rendered as, replaced by the caller (404, thank-you pages). */
export const SHELL_SLOT = '<orngpages-slot></orngpages-slot>';

/** The Layout with an empty slot for page content, for pages that aren't in `site.json` (404, thank-you). */
export function renderSiteShell(bundle: SiteBundle, options: RenderPageOptions): string {
  const { Layout } = bundle;
  return renderToStaticMarkup(
    <KitContext value={contextValue(options)}>
      <Layout>
        {/* @ts-expect-error -- custom element used as a string placeholder */}
        <orngpages-slot />
      </Layout>
    </KitContext>,
  );
}
