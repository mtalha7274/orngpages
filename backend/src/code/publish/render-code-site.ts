import { createHash } from 'node:crypto';
import type {
  RenderAsset,
  SearchSettings,
  SiteManifest,
  SitePage,
  SiteSettings,
  Theme,
} from '@repo/shared';
import {
  buildLocalBusinessJsonLd,
  cspHash,
  type RenderedFile,
  CLONE_RUNTIME_SCRIPT,
  RUNTIME_SCRIPT,
  STORE_CSS,
} from '@repo/site-components/server';
import { type Favicons, initialsSvg, type SiteFile } from '../../seo/render/favicons';
import {
  firstContentImage,
  ogLocale,
  robotsTxt,
  verificationMeta,
} from '../../seo/render/search-files';
import { belongsInSearch, isBuyerStep } from '../../seo/render/search-rules';
import { breadcrumbJsonLd, siteJsonLd } from '../../seo/render/structured-data';
import {
  APP_SETTINGS_PATH,
  appCurrency,
  type AppCollection,
  type AppDemoData,
  type PublicRecord,
  type RecordPageRef,
} from '@repo/shared/app';
import { type PrerenderApp, SHELL_KEY } from '../build/prerender';
import type { SiteBuildService } from '../build/site-build.service';
import { usesOriginalCss } from '../build/original-css';
import { markParams, pagesWithShells, shellFileFor } from '../../site-host/address-shells';
import { type CloneOrigins, cloneOrigins } from '../../site-host/clone-origins';
import { backendOf, SUPABASE_MODULE } from '@repo/shared/backend';
import { islandsAssetPath, loadSupabaseBundle } from '../build/vendor';

const HTML = 'text/html; charset=utf-8';
const SLOT = '<orngpages-slot></orngpages-slot>';

/** CLONE-IMPORT-PLAN LF2.3: one field of a published lead form, from its input's `data-field-*` attributes. */
export interface PublishedFormField {
  name: string;
  label: string;
  type: string;
  required: boolean;
}

/** A lead form as published: what the form endpoint accepts for it (B11.1). */
export interface PublishedForm {
  formKey: string;
  phone: 'required' | 'optional' | 'hidden';
  message: 'required' | 'optional';
  successMessage: string;
  /** LF2.3: every field in the form's order. Absent on forms published before LF2 (only the four core fields). */
  fields?: PublishedFormField[];
}

/** AS1.4: what a page's content was at a render, and since when, for the sitemap's `lastmod`. */
export interface PageStamp {
  hash: string;
  /** `YYYY-MM-DD`. */
  lastmod: string;
}

/** ANALYTICS-SEO-PLAN AS1: what a live render needs beyond the code. The preview leaves it out. */
export interface SiteSeoInput {
  search: SearchSettings;
  /** Free text from the intake or the agent ("hair salon"), for the schema.org type (AS1.6). */
  businessType?: string | null;
  kind?: 'website' | 'app' | 'mixed';
  /** AS1.2: the icon files, from the site's name and theme (known once it's built). */
  favicons?: (name: string, theme: Theme) => Promise<Favicons>;
  /** The last render's stamps (AS1.4); a page whose content is the same keeps its date. */
  previousStamps?: Record<string, PageStamp>;
}

export interface CodeSiteRenderResult {
  files: RenderedFile[];
  /** AS1.2: the icon files (some binary); only a live render has them. */
  iconFiles: SiteFile[];
  /** AS1.4: each sitemap page's content stamp. */
  stamps: Record<string, PageStamp>;
  /** `self` (DY3.2): the site loads the store islands file from its own origin. `frames` (SECURITY-FIXES-PLAN SF8.5):
   * origins the page may frame beyond the defaults (the OrngBot widget host). */
  cspHashes: {
    scripts: string[];
    styles: string[];
    self?: boolean;
    frames?: string[];
    /** CLONE-ORIGINAL-PLAN CO6.1: a cloned site's original addresses, for its CSP. */
    origins?: CloneOrigins;
    /** EXTERNAL-BACKEND-PLAN EB3.4: the site's own Supabase project (its ref), when app pages use it. */
    supabase?: string;
  };
  forms: PublishedForm[];
}

export interface RenderCodeSiteInput {
  files: ReadonlyMap<string, string>;
  siteUrl: string;
  publishedAt: Date;
  formEndpoint: string;
  turnstileSiteKey?: string;
  siteSettings: SiteSettings;
  assets: Readonly<Record<string, RenderAsset>>;
  /** PREVIEW-PLAN V1.1: `preview` renders the exact same documents plus the edit tools' source stamps and
   * placeholders for missing images (and lead forms that can't send). Publishing always uses `static`. */
  mode?: 'static' | 'preview';
  /** DY2.2: the site's live data and its record pages (`/shop/<slug>`), when it has an app. */
  app?: PrerenderApp;
  seo?: SiteSeoInput;
  /** ORNGBOT-PLAN OB10.3: the project's chat assistant, on a live render only. Without it the output is unchanged
   * (the golden test); with it every page loads the popup from the site's own `/_bot/v1.js`. `frameOrigin`
   * (SECURITY-FIXES-PLAN SF8.5): the widget host the popup frames its human check from, added to `frame-src`.
   * `script` (OPEN-SOURCE-PLAN OS0.7): the popup is another server's OrngBot's, loaded from there instead of the site's
   * own `/_bot/v1.js`; `origins` are what it uses there (its widget host, the logo's host), added to the page's CSP. */
  assistant?: { publicId: string; frameOrigin?: string; script?: string; origins?: string[] };
  /** SECURITY-FIXES-PLAN SF2.1: the "Report abuse" link, on a live render only, when reports are on. `everyPage` for
   * free sites; otherwise only store pages get it. Without it the output is unchanged (the golden test). */
  reportLink?: { url: string; everyPage: boolean };
  /** Where the business is (ISO code; the site's address when not given): an app without `app/settings.json` shows
   * money in its currency. */
  country?: string | null;
  /** BUILDER-ENHANCEMENTS K4: an app published on sample data is a demo. Its app pages carry the sample data, and the
   * kit answers every data call from it in the visitor's browser (nothing reaches the server). */
  demo?: AppDemoData;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** `/` → `index.html`, `/services/pools` → `services/pools/index.html` (served by path, C7.4). */
export function fileForPagePath(path: string): string {
  return path === '/' ? 'index.html' : `${path.slice(1)}/index.html`;
}

/** The preview's favicon (it has no icon files); a live render links real files (AS1.2). */
function initialsFavicon(name: string, theme: Theme): string {
  return `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(initialsSvg(name, theme))}"/>`;
}

/**
 * The preview's tab icon: the owner's own icon, else the logo, linked as it is (the preview's CSP allows our asset
 * storage and the stock library), else the initials (you, 2026-12-07: a new icon didn't show in the preview's tab).
 */
function previewFavicon(
  name: string,
  theme: Theme,
  settings: RenderCodeSiteInput['siteSettings'],
  assets: RenderCodeSiteInput['assets'],
): string {
  const image = settings.favicon ?? settings.logo;
  const url = image ? ('assetId' in image ? assets[image.assetId]?.url : image.url) : undefined;
  return url ? `<link rel="icon" href="${escapeHtml(url)}"/>` : initialsFavicon(name, theme);
}

interface DocumentInput {
  lang: string;
  siteName: string;
  url: string;
  title: string;
  description: string;
  image?: string;
  noindex?: boolean;
  theme: Theme;
  /** Favicon links (AS1.2), verification tags (AS1.11). */
  head: string;
  fontsUrl: string;
  css: string;
  script: string;
  jsonLd?: string;
  body: string;
  /** DY3.2: the islands bundle, on pages with an island. */
  islandsSrc?: string;
  appScripts?: string;
  /** OB10.3: the chat assistant's popup. */
  assistantScript?: string;
  /** SF2.1: the "Report abuse" link, after the site's own markup. */
  reportLink?: string;
}

/** DY3.2: the marker every store island renders around itself (`@orngpages/site-kit`'s `Island`). */
const ISLAND_MARKER = 'data-orngpages-island=';

function document(input: DocumentInput): string {
  const meta = [
    '<meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
    `<title>${escapeHtml(input.title)}</title>`,
    `<meta name="description" content="${escapeHtml(input.description)}"/>`,
    input.noindex ? '<meta name="robots" content="noindex"/>' : '',
    `<link rel="canonical" href="${escapeHtml(input.url)}"/>`,
    `<meta name="theme-color" content="${input.theme.colors.primary}"/>`,
    '<meta property="og:type" content="website"/>',
    `<meta property="og:site_name" content="${escapeHtml(input.siteName)}"/>`,
    `<meta property="og:title" content="${escapeHtml(input.title)}"/>`,
    `<meta property="og:description" content="${escapeHtml(input.description)}"/>`,
    `<meta property="og:url" content="${escapeHtml(input.url)}"/>`,
    input.image ? `<meta property="og:image" content="${escapeHtml(input.image)}"/>` : '',
    input.image ? `<meta property="og:image:alt" content="${escapeHtml(input.title)}"/>` : '',
    ogLocale(input.lang) ? `<meta property="og:locale" content="${ogLocale(input.lang)}"/>` : '',
    `<meta name="twitter:card" content="${input.image ? 'summary_large_image' : 'summary'}"/>`,
    input.head,
    '<link rel="preconnect" href="https://fonts.googleapis.com"/>',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin=""/>',
    `<link rel="stylesheet" href="${escapeHtml(input.fontsUrl)}" media="print" data-deferred-style=""/>`,
    `<noscript><link rel="stylesheet" href="${escapeHtml(input.fontsUrl)}"/></noscript>`,
    `<style>${input.css}</style>`,
    input.jsonLd ? `<script type="application/ld+json">${input.jsonLd}</script>` : '',
  ].join('');
  const islands =
    !input.appScripts && input.islandsSrc && input.body.includes(ISLAND_MARKER)
      ? `<script src="${escapeHtml(input.islandsSrc)}" defer></script>`
      : '';
  return `<!doctype html><html lang="${escapeHtml(input.lang)}"><head>${meta}</head><body>${input.body}${input.reportLink ?? ''}<script>${input.script}</script>${islands}${input.appScripts ?? ''}${input.assistantScript ?? ''}</body></html>`;
}

/**
 * SECURITY-FIXES-PLAN SF2.1: the "Report abuse" link. Outside the site's own root (so app pages have it too), in normal
 * flow (never fixed: it can't cover a bottom bar or the bot popup), small, in the site's text colour with less opacity.
 * Inline styles are allowed by every page's CSP (`style-src 'unsafe-inline'`).
 */
function reportLinkHtml(url: string): string {
  return `<p data-orngpages-report="" style="margin:0;padding:20px 16px 24px;text-align:center;font-size:12px;line-height:1.5"><a href="${escapeHtml(url)}" target="_blank" rel="nofollow noopener" style="color:inherit;opacity:0.6;text-decoration:underline;text-underline-offset:2px">Report abuse</a></p>`;
}

function messageSection(title: string, body: string): string {
  return `<section class="section"><div class="container-narrow stack is-centered-text"><h1>${escapeHtml(title)}</h1><p class="lead">${escapeHtml(body)}</p><a class="btn btn-lg" href="/">Back to the home page</a></div></section>`;
}

/** Markdown or long text as one plain line for a meta description. */
function plainText(value: unknown, max = 160): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const text = value
    .replaceAll(/[#*_`>[\]()!-]+/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function firstImage(record: PublicRecord, collection: AppCollection): string | undefined {
  for (const [name, field] of Object.entries(collection.fields)) {
    const value = record[name];
    if (field.type === 'image' && typeof value === 'string') {
      return value;
    }
    if (field.type === 'images' && Array.isArray(value) && typeof value[0] === 'string') {
      return value[0];
    }
  }
  return undefined;
}

/** DY2.2: schema.org Product data for a product's page (Google shows price and availability from it). */
function productJsonLd(
  ref: RecordPageRef,
  collection: AppCollection,
  url: string,
  currency: string,
): string {
  const record = ref.record;
  const images = Object.entries(collection.fields).flatMap(([name, field]) =>
    field.type === 'images' && Array.isArray(record[name])
      ? (record[name] as unknown[]).filter((value): value is string => typeof value === 'string')
      : field.type === 'image' && typeof record[name] === 'string'
        ? [record[name]]
        : [],
  );
  const price = typeof record.price === 'number' ? (record.price / 100).toFixed(2) : undefined;
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: collection.titleField ? record[collection.titleField] : undefined,
    description: plainText(record.description, 5000) ?? undefined,
    image: images.length > 0 ? images : undefined,
    sku: typeof record.sku === 'string' ? record.sku : undefined,
    offers: price
      ? {
          '@type': 'Offer',
          price,
          priceCurrency: currency,
          url,
          availability:
            record.stock === 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        }
      : undefined,
  }).replaceAll('<', '\\u003c');
}

/** The `required` attribute itself, not `data-field-required` or a label that says "required". */
const REQUIRED = /\srequired(?:=""|[\s/>])/;

const decodeAttribute = (value: string) =>
  value
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

const attribute = (tag: string, name: string): string | undefined => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? undefined : decodeAttribute(value);
};

/** LF2.3: the fields a form's inputs declare (`data-field-label`), in order; a radio or checkbox group once. */
function formFields(form: string): PublishedFormField[] {
  const fields = new Map<string, PublishedFormField>();
  for (const [tag] of form.matchAll(
    /<(?:input|select|textarea)\b[^>]*\sdata-field-label="[^>]*>/g,
  )) {
    const name = attribute(tag, 'name');
    if (!name || fields.has(name)) {
      continue;
    }
    fields.set(name, {
      name,
      label: attribute(tag, 'data-field-label') ?? name,
      type: attribute(tag, 'data-field-type') ?? 'text',
      required: /\sdata-field-required=""/.test(tag),
    });
  }
  return [...fields.values()];
}

/** Lead forms on the rendered pages, with the field rules the form endpoint enforces. */
export function extractForms(pages: Iterable<string>): PublishedForm[] {
  const forms = new Map<string, PublishedForm>();
  for (const html of pages) {
    for (const match of html.matchAll(/<form\b[^>]*data-contact-form[^>]*>[\s\S]*?<\/form>/g)) {
      const form = match[0];
      const formKey = /name="formKey" value="([^"]*)"/.exec(form)?.[1];
      if (!formKey || forms.has(formKey)) {
        continue;
      }
      const phoneInput = /<input[^>]*name="phone"[^>]*>/.exec(form)?.[0];
      const messageInput = /<textarea[^>]*name="message"[^>]*>/.exec(form)?.[0];
      const fields = formFields(form);
      forms.set(formKey, {
        formKey,
        phone: !phoneInput ? 'hidden' : REQUIRED.test(phoneInput) ? 'required' : 'optional',
        message: messageInput && REQUIRED.test(messageInput) ? 'required' : 'optional',
        successMessage:
          attribute(/<form\b[^>]*>/.exec(form)?.[0] ?? '', 'data-success-message') ??
          "Thanks! We'll be in touch soon.",
        ...(fields.length > 0 ? { fields } : {}),
      });
    }
  }
  return [...forms.values()];
}

/** C7.1 / C7.4: a code site as static files: one HTML document per page, 404, thank-you, robots and sitemap. */
export async function renderCodeSite(
  builder: SiteBuildService,
  input: RenderCodeSiteInput,
): Promise<CodeSiteRenderResult> {
  const year = input.publishedAt.getUTCFullYear();
  const mode = input.mode ?? 'static';
  const build = await builder.build(input.files, { mode, year });
  if (!build.ok || !build.manifest || !build.theme) {
    throw new Error(
      `The site doesn't build: ${build.diagnostics.map((d) => d.message).join('; ') || 'unknown error'}`,
    );
  }
  const manifest: SiteManifest = build.manifest;
  const theme = build.theme;
  // `<Price>` and `formatMoney` show the site's currency: its settings', else where the business is.
  const currency = appCurrency(
    input.files.get(APP_SETTINGS_PATH),
    input.country ?? input.siteSettings.address?.country,
  );
  const rendered = await builder.renderForPublish(
    build.js,
    manifest,
    {
      mode,
      year,
      formEndpoint: input.formEndpoint,
      turnstileSiteKey: input.turnstileSiteKey,
      currency,
    },
    input.app,
  );
  const siteUrl = input.siteUrl.replace(/\/+$/, '');
  // CLONE-ORIGINAL-PLAN CO5: a clone (its kept original CSS) also replays what the source's scripts did.
  const script = (
    usesOriginalCss(input.files) ? `${RUNTIME_SCRIPT};${CLONE_RUNTIME_SCRIPT}` : RUNTIME_SCRIPT
  ).replaceAll('</script', '<\\/script');
  const seo = input.seo;
  // AS1.6: a live render types the business (or marks an app as one) and names the site; the preview keeps it simple.
  const jsonLd = seo
    ? siteJsonLd({
        settings: input.siteSettings,
        siteUrl,
        assets: input.assets,
        siteName: manifest.name,
        businessType: seo.businessType,
        kind: seo.kind,
      })
    : JSON.stringify(
        buildLocalBusinessJsonLd(input.siteSettings, siteUrl, input.assets),
      ).replaceAll('<', '\\u003c');
  // AS1.9: hidden from search engines means every page says so.
  const hidden = seo?.search.hidden ?? false;
  const favicons = seo?.favicons ? await seo.favicons(manifest.name, theme) : undefined;
  const icon =
    favicons?.links ??
    (input.mode === 'preview'
      ? previewFavicon(manifest.name, theme, input.siteSettings, input.assets)
      : initialsFavicon(manifest.name, theme));
  const head = `${icon}${seo ? verificationMeta(seo.search) : ''}`;
  const home = manifest.pages.find((page) => page.path === '/')!;
  // DY3.2: a site with store islands ships the islands bundle as one of its files, and their styles.
  const hasIslands = Object.values(rendered).some((html) => html.includes(ISLAND_MARKER));
  const hasApp = manifest.pages.some((p) => p.render === 'app');
  const vendor = hasIslands || hasApp ? await builder.vendor(hasApp) : null;
  const islandsPath = vendor && hasIslands ? islandsAssetPath(vendor.islandsHash) : null;
  const css = hasIslands || hasApp ? `${build.css}${STORE_CSS}` : build.css;
  // OB10.3: the preview doesn't load the popup (the dashboard has the test chat).
  const assistant = input.mode !== 'preview' ? input.assistant : undefined;
  // SF2.1: every page of a free site, and store pages (islands, product pages) of every site. Never in the preview.
  const report = input.mode !== 'preview' ? input.reportLink : undefined;
  const reportFor = (body: string, storePage = false): string | undefined =>
    report && (report.everyPage || storePage || body.includes(ISLAND_MARKER))
      ? reportLinkHtml(report.url)
      : undefined;
  const common = {
    assistantScript: assistant
      ? assistant.script
        ? `<script src="${escapeHtml(assistant.script)}" defer data-bot="${escapeHtml(assistant.publicId)}"></script>`
        : `<script src="/_bot/v1.js" defer data-orngpages-bot="${escapeHtml(assistant.publicId)}"></script>`
      : undefined,
    lang: manifest.locale,
    siteName: manifest.name,
    theme,
    fontsUrl: build.fontsUrl,
    css,
    script,
    head,
    islandsSrc: islandsPath ? `/${islandsPath}` : undefined,
  };
  const pageDescription = (page: SitePage) => page.description ?? home.description ?? manifest.name;

  const appPath = vendor ? `_assets/app-runtime.${vendor.appHash}.js` : '';
  const codePath = `_assets/app-code.${createHash('sha256').update(build.js).digest('hex').slice(0, 16)}.js`;
  // EXTERNAL-BACKEND-PLAN EB3.2: the owner's Supabase, when the site's code uses its client. Between the runtime, which
  // makes the module table, and the site's code, which reads it (deferred scripts run in order).
  const backend = hasApp ? backendOf(input.files) : null;
  const supabase =
    backend && build.js.includes(`modules["${SUPABASE_MODULE}"]`)
      ? await loadSupabaseBundle()
      : null;
  const supabasePath = supabase ? `_assets/supabase.${supabase.hash}.js` : '';
  const appScripts = hasApp
    ? `<script src="/${appPath}" defer></script>${supabase ? `<script src="/${supabasePath}" defer data-orngpages-supabase="${backend!.ref}"></script>` : ''}<script src="/${codePath}" defer></script>`
    : '';
  const appBody = (body: string) =>
    `<div id="orngpages-app">${body}</div><script type="application/json" id="orngpages-app-config">${JSON.stringify({ manifest, mode: input.mode ?? 'static', year: input.publishedAt.getUTCFullYear(), path: '/', formEndpoint: input.formEndpoint, turnstileSiteKey: input.turnstileSiteKey, data: input.app?.data, currency, ...(input.demo ? { demo: input.demo } : {}) }).replaceAll('<', '\\u003c')}</script>`;
  const files: RenderedFile[] = manifest.pages.map((page) => ({
    path: fileForPagePath(page.path),
    contentType: HTML,
    body: document({
      ...common,
      url: `${siteUrl}${page.path === '/' ? '/' : page.path}`,
      title: page.title,
      description: pageDescription(page),
      // AS1.3: signed-in, role and buyer-step pages stay out of search, like the sitemap leaves them out.
      noindex:
        hidden || (page.access !== undefined && page.access !== 'public') || isBuyerStep(page.path),
      // AS1.5: the page's own share image, the home page's, then the page's first photo.
      image: page.ogImage ?? home.ogImage ?? firstContentImage(rendered[page.path] ?? '', siteUrl),
      jsonLd: page.path === '/' ? jsonLd : breadcrumbJsonLd(manifest, page, siteUrl),
      body: page.render === 'app' ? appBody(rendered[page.path]!) : rendered[page.path]!,
      appScripts: page.render === 'app' ? appScripts : undefined,
      reportLink: reportFor(rendered[page.path]!),
    }),
  }));

  // DY2.2: one page per record, titled and described by the record, with Product data on product pages.
  const schema = build.app?.schema;
  const recordPaths = Object.entries(input.app?.recordPages ?? {});
  for (const [path, ref] of recordPaths) {
    const collection = schema?.collections[ref.collection];
    const body = rendered[path];
    if (!collection || body === undefined) {
      continue;
    }
    const url = `${siteUrl}${path}`;
    const title = collection.titleField ? ref.record[collection.titleField] : null;
    files.push({
      path: fileForPagePath(path),
      contentType: HTML,
      body: document({
        ...common,
        url,
        title: typeof title === 'string' && title ? `${title} | ${manifest.name}` : manifest.name,
        description: plainText(ref.record.description) ?? pageDescription(home),
        noindex: hidden,
        image:
          firstImage(ref.record, collection) ?? home.ogImage ?? firstContentImage(body, siteUrl),
        jsonLd:
          collection.block === 'products'
            ? productJsonLd(ref, collection, url, input.app!.data.currency)
            : undefined,
        body,
        reportLink: reportFor(body, collection.block === 'products'),
      }),
    });
  }

  const forms = extractForms(Object.values(rendered));
  const shell = rendered[SHELL_KEY] ?? SLOT;
  const withMessage = (title: string, body: string) =>
    shell.replace(SLOT, messageSection(title, body));
  files.push(
    {
      path: '404.html',
      contentType: HTML,
      body: document({
        ...common,
        url: `${siteUrl}/404`,
        title: `Page not found | ${manifest.name}`,
        description: pageDescription(home),
        noindex: true,
        // AS2.2: the runtime reports hits here as broken links (the SEO page's list), not as pages.
        head: `${head}<meta name="orngpages-status" content="404"/>`,
        body: withMessage("We couldn't find that page", 'It may have moved. Try the home page.'),
        reportLink: reportFor(''),
      }),
    },
    {
      path: 'thank-you.html',
      contentType: HTML,
      body: document({
        ...common,
        url: `${siteUrl}/thank-you`,
        title: `Message sent | ${manifest.name}`,
        description: pageDescription(home),
        noindex: true,
        body: withMessage(
          'Message sent',
          forms[0]?.successMessage ?? "Thanks! We'll be in touch soon.",
        ),
        reportLink: reportFor(''),
      }),
    },
  );

  if (hasApp && vendor) {
    files.push(
      { path: appPath, contentType: 'text/javascript; charset=utf-8', body: vendor.app },
      { path: codePath, contentType: 'text/javascript; charset=utf-8', body: build.js },
    );
    if (supabase)
      files.push({
        path: supabasePath,
        contentType: 'text/javascript; charset=utf-8',
        body: supabase.js,
      });
    const dynamic = manifest.pages.find((p) => p.render === 'app' && p.path.includes(':'));
    const appShell = (
      path: string,
      about: Pick<DocumentInput, 'title' | 'description' | 'url' | 'image'>,
    ) =>
      files.push({
        path,
        contentType: HTML,
        body: document({
          ...common,
          ...about,
          noindex: true,
          body: appBody(''),
          appScripts,
          reportLink: reportFor(''),
        }),
      });
    if (dynamic)
      appShell('app-shell.html', {
        title: manifest.name,
        description: pageDescription(home),
        url: siteUrl,
      });
    for (const page of pagesWithShells(manifest))
      appShell(shellFileFor(page), {
        title: page.title,
        description: pageDescription(page),
        url: `${siteUrl}${markParams(page, page.path)}`,
        image: page.ogImage ? markParams(page, page.ogImage) : home.ogImage,
      });
  }
  // AS1.4: a page's `lastmod` moves only when its content changed since the last render (Google ignores `lastmod`
  // on sites where every date is the publish date).
  const today = input.publishedAt.toISOString().slice(0, 10);
  const stamps: Record<string, PageStamp> = {};
  const sitemapPaths = [
    ...manifest.pages.filter(belongsInSearch).map((page) => page.path),
    ...recordPaths.map(([path]) => path),
  ];
  for (const path of sitemapPaths) {
    const hash = createHash('sha1')
      .update(rendered[path] ?? '')
      .digest('hex')
      .slice(0, 16);
    const previous = seo?.previousStamps?.[path];
    stamps[path] = { hash, lastmod: previous?.hash === hash ? previous.lastmod : today };
  }
  const urls = sitemapPaths
    .map(
      (path) =>
        `<url><loc>${escapeHtml(`${siteUrl}${path}`)}</loc><lastmod>${stamps[path]!.lastmod}</lastmod></url>`,
    )
    .join('');
  files.push(
    {
      path: 'robots.txt',
      contentType: 'text/plain; charset=utf-8',
      body: seo
        ? robotsTxt(siteUrl, seo.search)
        : `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`,
    },
    {
      path: 'sitemap.xml',
      contentType: 'application/xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`,
    },
  );

  if (vendor && islandsPath) {
    files.push({
      path: islandsPath,
      contentType: 'text/javascript; charset=utf-8',
      body: vendor.islands,
    });
  }

  return {
    files,
    iconFiles: favicons?.files ?? [],
    stamps,
    cspHashes: {
      scripts: [cspHash(script)],
      styles: [cspHash(css)],
      // OB10.3: the popup is a file on the site's own origin, like the islands.
      ...(hasIslands || hasApp || (assistant && !assistant.script) ? { self: true } : {}),
      // SF8.5: and frames its human check from the widget host.
      ...(assistant?.frameOrigin ? { frames: [assistant.frameOrigin] } : {}),
      // OS0.7: another server's popup loads, calls and shows its logo from there.
      ...(assistant?.script && assistant.origins?.length ? { widget: assistant.origins } : {}),
      // CO6.1: a clone (its kept original CSS) loads from and sends to the original's addresses.
      ...(usesOriginalCss(input.files)
        ? {
            origins: cloneOrigins(
              files.filter((file) => file.path.endsWith('.html')).map((file) => file.body),
              css,
            ),
          }
        : {}),
      // EB3.4: the site may call its own Supabase project, and show files kept there. Nothing else.
      ...(backend ? { supabase: backend.ref } : {}),
    },
    forms,
  };
}
