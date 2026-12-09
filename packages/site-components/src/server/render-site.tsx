import { createHash } from 'node:crypto';
import type { RenderAsset, Section, Seo, SiteSettings, Theme } from '@repo/shared';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveImage } from '../primitives/ResponsiveImage';
import { RUNTIME_SCRIPT } from '../runtime/script.generated';
import { SiteRenderer } from '../SiteRenderer';
import { SITE_CSS } from '../styles/site-css.generated';
import { googleFontsUrl, themeToCss } from '../theme';
import { buildLocalBusinessJsonLd } from './json-ld';

/** Everything needed to render a published site (stored immutably on the deployment, B10.2.1). */
export interface SiteSnapshot {
  theme: Theme;
  siteSettings: SiteSettings;
  seo: Seo;
  sections: readonly Section[];
  assets: Readonly<Record<string, RenderAsset>>;
}

export interface RenderSiteOptions {
  /** Public origin, e.g. https://crystal-clear-pools.ourdomain.com */
  siteUrl: string;
  publishedAt: Date;
  formEndpoint?: string;
  turnstileSiteKey?: string;
  lang?: string;
}

export interface RenderedFile {
  path: string;
  contentType: string;
  body: string;
}

export interface RenderSiteResult {
  files: RenderedFile[];
  /** CSP source values for the inline script and style. */
  cspHashes: { scripts: string[]; styles: string[] };
}

const HTML = 'text/html; charset=utf-8';
const LAYOUT_TYPES = new Set(['announcement-bar', 'navbar', 'footer']);

export function cspHash(content: string): string {
  return `'sha256-${createHash('sha256').update(content, 'utf8').digest('base64')}'`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function initialsFavicon({ businessName }: SiteSettings, { colors }: Theme): string {
  const initials = businessName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${colors.primary}"/><text x="32" y="41" font-family="system-ui,sans-serif" font-size="26" font-weight="700" text-anchor="middle" fill="${colors.primaryForeground}">${escapeXml(initials)}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function socialImageUrl({ seo, sections, assets }: SiteSnapshot): string | undefined {
  const hero = sections.find((section) => section.type === 'hero' && section.isVisible);
  const image = seo.ogImage ?? (hero?.type === 'hero' ? hero.content.image : undefined);
  const src = image ? resolveImage(image, assets)?.src : undefined;
  return src?.startsWith('https://') ? src : undefined;
}

interface DocumentProps {
  snapshot: SiteSnapshot;
  options: RenderSiteOptions;
  siteUrl: string;
  path: string;
  title: string;
  description: string;
  noindex?: boolean;
  css: string;
  script: string;
  jsonLd?: string;
  children: ReactNode;
}

function SiteDocument({
  snapshot,
  options,
  siteUrl,
  path,
  title,
  description,
  noindex,
  css,
  script,
  jsonLd,
  children,
}: DocumentProps) {
  const { theme, siteSettings, assets } = snapshot;
  const url = `${siteUrl}${path}`;
  const image = socialImageUrl(snapshot);
  const logo = siteSettings.logo ? resolveImage(siteSettings.logo, assets)?.src : undefined;

  return (
    <html lang={options.lang ?? 'en'}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        {noindex && <meta name="robots" content="noindex" />}
        <link rel="canonical" href={url} />
        <meta name="theme-color" content={theme.colors.primary} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={siteSettings.businessName} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={url} />
        {image && <meta property="og:image" content={image} />}
        <meta name="twitter:card" content={image ? 'summary_large_image' : 'summary'} />
        <link rel="icon" href={logo ?? initialsFavicon(siteSettings, theme)} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* Fonts must not block the first paint: the runtime switches media to "all" once the file loads. */}
        <link rel="stylesheet" href={googleFontsUrl(theme)} media="print" data-deferred-style="" />
        <noscript>
          <link rel="stylesheet" href={googleFontsUrl(theme)} />
        </noscript>
        {/* Generated CSS (site bundle + validated theme variables), not owner content. */}
        {/* oxlint-disable-next-line react/no-danger */}
        <style dangerouslySetInnerHTML={{ __html: css }} />
        {jsonLd && (
          // oxlint-disable-next-line react/no-danger
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
        )}
      </head>
      <body>
        {children}
        {/* oxlint-disable-next-line react/no-danger */}
        <script dangerouslySetInnerHTML={{ __html: script }} />
      </body>
    </html>
  );
}

function MessagePage({ title, body }: { title: string; body: string }) {
  return (
    <section className="section">
      <div className="container-narrow stack is-centered-text">
        <h1>{title}</h1>
        <p className="lead">{body}</p>
        <a className="btn btn-lg" href="/">
          Back to the home page
        </a>
      </div>
    </section>
  );
}

const toDocument = (element: ReactElement) => `<!doctype html>${renderToStaticMarkup(element)}`;

/** Renders a published site to static files (F3.6). Output is byte-identical for the same snapshot and options. */
export function renderSiteToHtml(
  snapshot: SiteSnapshot,
  options: RenderSiteOptions,
): RenderSiteResult {
  const siteUrl = options.siteUrl.replace(/\/+$/, '');
  const { siteSettings: settings, seo, theme } = snapshot;
  const title =
    seo.title ??
    (settings.tagline ? `${settings.businessName} | ${settings.tagline}` : settings.businessName);
  const description =
    seo.description ??
    settings.tagline ??
    `${settings.businessName}${settings.serviceArea ? ` serving ${settings.serviceArea}` : ''}.`;

  const css = `${SITE_CSS}${themeToCss(theme)}`;
  const script = RUNTIME_SCRIPT.replaceAll('</script', '<\\/script');
  const jsonLd = JSON.stringify(
    buildLocalBusinessJsonLd(settings, siteUrl, snapshot.assets),
  ).replaceAll('<', '\\u003c');

  const rendererProps = {
    theme,
    siteSettings: settings,
    seo,
    assets: snapshot.assets,
    mode: 'static',
    year: options.publishedAt.getUTCFullYear(),
    formEndpoint: options.formEndpoint ?? '/_forms/contact',
    turnstileSiteKey: options.turnstileSiteKey,
    includeThemeStyle: false,
  } as const;
  const documentProps = { snapshot, options, siteUrl, description, css, script };
  const layoutSections = snapshot.sections.filter((section) => LAYOUT_TYPES.has(section.type));
  const contactForm = snapshot.sections.find((section) => section.type === 'contact-form');
  const successMessage =
    contactForm?.type === 'contact-form'
      ? contactForm.content.successMessage
      : "Thanks! We'll be in touch soon.";

  const index = toDocument(
    <SiteDocument {...documentProps} path="/" title={title} jsonLd={jsonLd}>
      <SiteRenderer {...rendererProps} sections={snapshot.sections} />
    </SiteDocument>,
  );
  const notFound = toDocument(
    <SiteDocument
      {...documentProps}
      path="/404"
      title={`Page not found | ${settings.businessName}`}
      noindex
    >
      <SiteRenderer {...rendererProps} sections={layoutSections} pageTitleSectionId={null}>
        <MessagePage
          title="We couldn't find that page"
          body="It may have moved. Everything we offer is on the home page."
        />
      </SiteRenderer>
    </SiteDocument>,
  );
  const thankYou = toDocument(
    <SiteDocument
      {...documentProps}
      path="/thank-you"
      title={`Message sent | ${settings.businessName}`}
      noindex
    >
      <SiteRenderer {...rendererProps} sections={layoutSections} pageTitleSectionId={null}>
        <MessagePage title="Message sent" body={successMessage} />
      </SiteRenderer>
    </SiteDocument>,
  );

  const lastModified = options.publishedAt.toISOString().slice(0, 10);
  return {
    files: [
      { path: 'index.html', contentType: HTML, body: index },
      { path: '404.html', contentType: HTML, body: notFound },
      { path: 'thank-you.html', contentType: HTML, body: thankYou },
      {
        path: 'robots.txt',
        contentType: 'text/plain; charset=utf-8',
        body: `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`,
      },
      {
        path: 'sitemap.xml',
        contentType: 'application/xml; charset=utf-8',
        body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escapeXml(`${siteUrl}/`)}</loc><lastmod>${lastModified}</lastmod></url></urlset>\n`,
      },
    ],
    cspHashes: { scripts: [cspHash(script)], styles: [cspHash(css)] },
  };
}
