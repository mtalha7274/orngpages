import { readFile } from 'node:fs/promises';
import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { Browser, Page } from 'playwright';
import sharp from 'sharp';
import { STORE_CSS } from '@repo/site-components/server';
import type { SiteBuild } from './site-build.service';

/** CN6.5: a whole page at one width, with its sections' boxes (CSS px; h 0 when hidden at that width). */
export interface FullPageShot {
  png: Uint8Array;
  sections: { id: string; y: number; h: number }[];
}

export interface FullPageShots {
  desktop: FullPageShot;
  phone: FullPageShot;
}

/** After Chromium fails to start, the next try waits this long. */
export const LAUNCH_RETRY_MS = 60_000;

/** CN6.5: as tall as the clone capture's pages (`MAX_PAGE_HEIGHT` in `page-capture.service.ts`). */
const FULL_PAGE_MAX = 12_000;

/** CN6.5: the page's own sections, top to bottom: `data-section-id` elements not inside another one. Runs in the page. */
const SECTION_BOXES = `[...document.querySelectorAll('[data-section-id]')]
  .filter((el) => !el.parentElement || !el.parentElement.closest('[data-section-id]'))
  .map((el) => {
    const r = el.getBoundingClientRect();
    const hidden = getComputedStyle(el).display === 'none' || r.height < 2;
    return { id: el.getAttribute('data-section-id') || '', y: Math.round(r.top + scrollY), h: hidden ? 0 : Math.round(r.height) };
  })`;

export interface SiteScreenshots {
  desktop: Uint8Array;
  /** Null when not asked for (CHAT-RELIABILITY-PLAN R2.5: only when the layout or CSS changed). */
  mobile: Uint8Array | null;
}

const DESKTOP = { width: 1280, height: 900 };
const MOBILE = { width: 390, height: 844 };
// Pages open with reduced motion (BQ8.2): a full-page shot doesn't scroll, so `reveal` blocks below the fold would
// stay at their start (invisible). The shot shows them as a visitor sees them once scrolled.
/** Where two half-width columns first sit side by side (`md:`); forms are measured here as well as on a phone. */
const TABLET = { width: 768, height: 1024 };
/** Narrower than this, a field cuts off what's typed in it (a date shows "dd/mn"). */
const MIN_FIELD_PX = 170;
/** How much of a long page is captured: the top of the page, where layout problems show first. */
const MAX_HEIGHT = { desktop: 1_600, mobile: 2_000 };
/** Models bill images by pixels, not bytes (most tile them in ~28 px patches), so the desktop shot is laid out at
 * 1280 px and then scaled down: about a third of the pixels of a full-size 1280×2600 shot, text still readable. */
const OUTPUT_WIDTH = { desktop: 960, mobile: 390 };
const JPEG = { quality: 60, mozjpeg: true };
const PAGE_TIMEOUT_MS = 15_000;
/** PRODUCT-REVIEW §2.5: relative links and the form's action resolve here, and nothing ever leaves the browser. */
const CHECK_ORIGIN = 'https://site-check.invalid';
/** The kit's store and app styles go with a site's own CSS when a page has an island (`render-code-site.ts`). */
const ISLAND_MARKER = 'data-orngpages-island=';

/** The CSS a visitor's page loads: the site's own, plus the kit's store styles where the live render adds them. */
export function pageCss(build: Pick<SiteBuild, 'css' | 'pages' | 'manifest'>): string {
  const islands = Object.values(build.pages).some((html) => html.includes(ISLAND_MARKER));
  const app = build.manifest?.pages.some((page) => page.render === 'app') ?? false;
  return islands || app ? `${build.css}${STORE_CSS}` : build.css;
}

/** How long a filled-in form gets to send its request. */
const FORM_TIMEOUT_MS = 3_000;
/** axe-core's impacts worth a fix pass; minor and moderate ones would only add noise. */
const SERIOUS = new Set(['serious', 'critical']);

/**
 * The page's HTML goes in, then it gets up to PAGE_TIMEOUT_MS for its fonts and images. A slow outside host (a font,
 * a photo) leaves that file missing from the shot instead of failing the whole check (a CI run, 2026-11-02).
 */
async function loadPage(page: Page, html: string): Promise<void> {
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT_MS });
  await page.waitForLoadState('networkidle', { timeout: PAGE_TIMEOUT_MS }).catch(() => undefined);
}

/** One checked page: what a visitor sees, and what a browser found wrong, in plain words for the builder. */
export interface PageCheck {
  path: string;
  desktop: Uint8Array;
  mobile: Uint8Array;
  problems: string[];
}

/** What axe-core reports for one rule (the parts the check reads). */
interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: string[] }[];
}

/**
 * AI-COST-PLAN Q3.3: the page as a visitor sees it, for the model's one visual check after design work. Uses the
 * Playwright Chromium already used for template thumbnails; where there's no browser (a slim production image),
 * `capture` returns null once logged, and the check is skipped rather than failing the run.
 */
@Injectable()
export class SiteScreenshotService implements OnApplicationShutdown {
  private readonly logger = new Logger(SiteScreenshotService.name);
  /** The browser started (or starting); null before the first use, after a failed start, and after it closed. */
  private browser: Promise<Browser | null> | null = null;
  /** When the last start failed: no new try until `LAUNCH_RETRY_MS` after it. */
  private failedAt: number | null = null;

  async capture(
    build: SiteBuild,
    path = '/',
    { mobile = true }: { mobile?: boolean } = {},
  ): Promise<SiteScreenshots | null> {
    const body = build.pages[path];
    const browser = body ? await this.launch() : null;
    if (!browser || !body) {
      return null;
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${build.fontsUrl}"><style>${pageCss(build)}</style></head><body>${body}</body></html>`;
    const shoot = async (
      viewport: { width: number; height: number },
      maxHeight: number,
      outputWidth: number,
    ) => {
      const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
      try {
        await loadPage(page, html);
        // Runs in the page (the backend has no DOM types).
        const height = await page.evaluate<number>('document.documentElement.scrollHeight');
        const png = await page.screenshot({
          type: 'png',
          fullPage: true,
          clip: { x: 0, y: 0, width: viewport.width, height: Math.min(height, maxHeight) },
        });
        return new Uint8Array(
          await sharp(png)
            .resize({ width: outputWidth, withoutEnlargement: true })
            .jpeg(JPEG)
            .toBuffer(),
        );
      } finally {
        await page.close();
      }
    };
    try {
      const [desktop, phone] = await Promise.all([
        shoot(DESKTOP, MAX_HEIGHT.desktop, OUTPUT_WIDTH.desktop),
        mobile ? shoot(MOBILE, MAX_HEIGHT.mobile, OUTPUT_WIDTH.mobile) : null,
      ]);
      return { desktop, mobile: phone };
    } catch (error) {
      this.logger.warn(
        `screenshots.failed ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /**
   * CLONE-IMPORT-PLAN CN6.5: a page of the build at the clone capture's widths (1280 and 390 px), the whole page up to
   * FULL_PAGE_MAX px as a PNG, with its top-level sections' boxes (`data-section-id` not inside another one), for the
   * pixel comparison with the source. Null when there's no browser or no such page.
   */
  async pageShots(build: SiteBuild, path: string): Promise<FullPageShots | null> {
    const body = build.pages[path];
    const browser = body ? await this.launch() : null;
    if (!browser || !body) {
      return null;
    }
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><base href="${CHECK_ORIGIN}${path}"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${build.fontsUrl}"><style>${pageCss(build)}</style></head><body>${body}</body></html>`;
    const shoot = async (viewport: { width: number; height: number }): Promise<FullPageShot> => {
      const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
      try {
        // Nothing leaves the browser but the fonts and photos a visitor's browser would load.
        await page.route('**/*', (route) =>
          route.request().method() === 'GET' && !route.request().url().startsWith(CHECK_ORIGIN)
            ? route.continue()
            : route.fulfill({ status: 404, body: '' }),
        );
        await loadPage(page, html);
        const sections = await page.evaluate<FullPageShot['sections']>(SECTION_BOXES);
        const height = await page.evaluate<number>('document.documentElement.scrollHeight');
        const png = await page.screenshot({
          type: 'png',
          fullPage: true,
          clip: {
            x: 0,
            y: 0,
            width: viewport.width,
            height: Math.max(1, Math.min(height, FULL_PAGE_MAX)),
          },
        });
        return { png: new Uint8Array(png), sections };
      } finally {
        await page.close();
      }
    };
    try {
      const desktop = await shoot(DESKTOP);
      const phone = await shoot(MOBILE);
      return { desktop, phone };
    } catch (error) {
      this.logger.warn(
        `screenshots.page_failed path=${path} ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /**
   * PRODUCT-REVIEW §2.5: test pages like a visitor, not only look at them. Each page gets a desktop and a phone
   * screenshot plus checks no model is needed for: the page wider than a phone, a menu that can't be opened on
   * phones, links to pages that don't exist, a contact form that doesn't send when filled in (its request is caught
   * here, so no lead is made), and axe-core's serious accessibility problems. Null when there's no browser.
   */
  async inspect(build: SiteBuild, paths: readonly string[]): Promise<PageCheck[] | null> {
    const browser = await this.launch();
    if (!browser) {
      return null;
    }
    // Record pages (`/shop/:slug`, from site.json or app/schema.json) stand for every record's page.
    const known = new Set([
      ...Object.keys(build.pages),
      ...(build.manifest?.pages.map((page) => page.path) ?? []),
      ...Object.values(build.app?.schema?.collections ?? {}).flatMap((collection) =>
        collection.pages ? [collection.pages.path] : [],
      ),
    ]);
    const axe = await this.axeSource();
    const checks: PageCheck[] = [];
    for (const path of paths) {
      const body = build.pages[path];
      if (!body) {
        continue;
      }
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><base href="${CHECK_ORIGIN}${path}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${path}</title><link rel="stylesheet" href="${build.fontsUrl}"><style>${pageCss(build)}</style></head><body>${body}</body></html>`;
      try {
        // eslint-disable-next-line no-await-in-loop -- a page or three, one at a time keeps the browser light
        checks.push(await this.inspectPage(browser, html, path, known, axe));
      } catch (error) {
        this.logger.warn(
          `site_check.failed path=${path} ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return checks;
  }

  private async inspectPage(
    browser: Browser,
    html: string,
    path: string,
    known: ReadonlySet<string>,
    axe: string | null,
  ): Promise<PageCheck> {
    const problems: string[] = [];
    const open = async (viewport: { width: number; height: number }) => {
      const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
      const posts: string[] = [];
      // No post ever leaves the browser, whatever its address (a form's action is the real form endpoint): it's
      // recorded and answered here, so the check never makes a lead. Relative addresses get a quick 404.
      await page.route('**/*', (route) => {
        const request = route.request();
        if (request.method() !== 'GET' && request.method() !== 'HEAD') {
          posts.push(request.postData() ?? '');
          return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Thanks</p>' });
        }
        return request.url().startsWith(CHECK_ORIGIN)
          ? route.fulfill({ status: 404, body: '' })
          : route.continue();
      });
      const load = () => loadPage(page, html);
      await load();
      return { page, posts, load };
    };

    const desktop = await open(DESKTOP);
    const phone = await open(MOBILE);
    try {
      const [desktopShot, mobileShot] = await Promise.all([
        this.shot(desktop.page, DESKTOP, MAX_HEIGHT.desktop, OUTPUT_WIDTH.desktop),
        this.shot(phone.page, MOBILE, MAX_HEIGHT.mobile, OUTPUT_WIDTH.mobile),
      ]);
      problems.push(...(await phoneProblems(phone.page)));
      problems.push(...(await this.fieldProblems(phone.page, open)));
      problems.push(...(await linkProblems(desktop.page, known)));
      if (axe) {
        problems.push(...(await accessibilityProblems(desktop.page, axe)));
      }
      // Last: sending a form leaves the page.
      problems.push(...(await formProblems(desktop.page, desktop.posts, desktop.load)));
      return { path, desktop: desktopShot, mobile: mobileShot, problems };
    } finally {
      await Promise.all([desktop.page.close(), phone.page.close()]);
    }
  }

  /** BQ9 (2026-10-18 benchmark): form fields squeezed on a phone or a tablet, by a card inside a coloured panel inside
   * a section, or by fields set side by side in a half-width column. The tablet is opened only for a page with fields. */
  private async fieldProblems(
    phone: Page,
    open: (viewport: { width: number; height: number }) => Promise<{ page: Page }>,
  ): Promise<string[]> {
    if (!(await phone.evaluate<boolean>(`document.querySelector('form') !== null`))) {
      return [];
    }
    const tablet = await open(TABLET);
    try {
      const squeezed = new Map<string | null, { px: number; widths: number[] }>();
      for (const [page, width] of [
        [phone, MOBILE.width],
        [tablet.page, TABLET.width],
      ] as const) {
        // eslint-disable-next-line no-await-in-loop -- two pages, one after the other
        for (const { section, px } of await squeezedFields(page)) {
          const seen = squeezed.get(section) ?? { px, widths: [] };
          squeezed.set(section, { px: Math.min(seen.px, px), widths: [...seen.widths, width] });
        }
      }
      return [...squeezed].map(
        ([section, { px, widths }]) =>
          `Form fields${section ? ` in "${section}"` : ''} are only ${px} px wide on a ${widths.join(' px and a ')} px screen, so what's typed is cut off. Keep one padded box around a form (never a card inside a coloured panel inside the section), fields one per row unless the form spans the page (\`sm:grid-cols-2\` only on a full-width form), and form columns side by side only from \`lg:\`.`,
      );
    } finally {
      await tablet.page.close();
    }
  }

  private async shot(
    page: Page,
    viewport: { width: number; height: number },
    maxHeight: number,
    outputWidth: number,
  ): Promise<Uint8Array> {
    const height = await page.evaluate<number>('document.documentElement.scrollHeight');
    const png = await page.screenshot({
      type: 'png',
      fullPage: true,
      clip: { x: 0, y: 0, width: viewport.width, height: Math.min(height, maxHeight) },
    });
    return new Uint8Array(
      await sharp(png)
        .resize({ width: outputWidth, withoutEnlargement: true })
        .jpeg(JPEG)
        .toBuffer(),
    );
  }

  private axeLoaded: Promise<string | null> | null = null;

  /** axe-core's browser bundle, read once; null (accessibility skipped) if it can't be found. */
  private axeSource(): Promise<string | null> {
    this.axeLoaded ??= readFile(require.resolve('axe-core/axe.min.js'), 'utf8').catch(
      (error: unknown) => {
        this.logger.warn(`site_check.no_axe ${String(error)}`);
        return null;
      },
    );
    return this.axeLoaded;
  }

  async onApplicationShutdown(): Promise<void> {
    const browser = await this.browser;
    await browser?.close().catch(() => undefined);
  }

  /** Playwright's Chromium. A method of its own so tests can stand in for it. */
  protected startBrowser(): Promise<Browser> {
    return import('playwright').then(({ chromium }) => chromium.launch());
  }

  /**
   * The shared browser, started on first use. A failed start isn't kept for the life of the process: the next use after
   * `LAUNCH_RETRY_MS` tries again (Chromium installed since, a passing hiccup), and uses before that answer null at once
   * rather than each waiting on a slow failing start and warning again. A browser that crashes or is closed is started
   * afresh on the next use.
   */
  protected launch(): Promise<Browser | null> {
    if (this.browser) return this.browser;
    if (this.failedAt !== null && Date.now() - this.failedAt < LAUNCH_RETRY_MS) {
      return Promise.resolve(null);
    }
    const starting: Promise<Browser | null> = this.startBrowser().then(
      (browser) => {
        this.failedAt = null;
        browser.on('disconnected', () => {
          if (this.browser === starting) this.browser = null;
        });
        return browser;
      },
      (error: unknown) => {
        this.failedAt = Date.now();
        if (this.browser === starting) this.browser = null;
        this.logger.warn(
          `screenshots.unavailable: no Chromium for the visual check (${error instanceof Error ? error.message.split('\n')[0] : String(error)}). Install one with \`pnpm setup:browser\`; tried again in ${LAUNCH_RETRY_MS / 1000} s.`,
        );
        return null;
      },
    );
    this.browser = starting;
    return starting;
  }
}

/** The section a selector's element sits in (`data-section-id`), for problems the builder can find. */
const SECTION_OF = `(el) => el.closest('[data-section-id]')?.getAttribute('data-section-id') ?? null`;

/** Fields someone types into, in a form (a number stepper, a checkbox or a sort menu is small on purpose). */
const FIELDS =
  'textarea, select, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=number]):not([type=range]):not([type=color]):not([type=file]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image])';

/** The narrowest visible field per section, for the ones under `MIN_FIELD_PX`. */
function squeezedFields(page: Page): Promise<{ section: string | null; px: number }[]> {
  return page.evaluate(`(() => {
    const worst = new Map();
    for (const el of document.querySelectorAll(${JSON.stringify(FIELDS)})) {
      const box = el.getBoundingClientRect();
      // Off screen is a spam trap (the lead form's company field, about 170 px wide), never a field someone types in:
      // it flagged the caterer's and Karachi's forms as squeezed (golden runs, 2026-10-24).
      const offScreen = box.right <= 0 || box.left >= document.documentElement.clientWidth;
      if (!el.closest('form') || box.width === 0 || box.height === 0 || offScreen || box.width >= ${MIN_FIELD_PX}) continue;
      const section = (${SECTION_OF})(el);
      const px = Math.round(box.width);
      if (!worst.has(section) || worst.get(section) > px) worst.set(section, px);
    }
    return [...worst].map(([section, px]) => ({ section, px }));
  })()`);
}

/** On a 390 px phone: anything wider than the screen, and a menu with no way to open it. */
async function phoneProblems(page: Page): Promise<string[]> {
  const problems: string[] = [];
  // Runs in the page (the backend has no DOM types).
  const overflow = await page.evaluate<{ width: number; section: string | null } | null>(`(() => {
    const limit = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= limit + 1) return null;
    let worst = null;
    for (const el of document.body.querySelectorAll('*')) {
      const right = el.getBoundingClientRect().right;
      if (right > limit + 1 && (!worst || right > worst.right)) worst = { el, right };
    }
    return { width: document.documentElement.scrollWidth, section: worst ? (${SECTION_OF})(worst.el) : null };
  })()`);
  if (overflow) {
    problems.push(
      `On phones the page is ${overflow.width} px wide, wider than the 390 px screen${overflow.section ? `: the cause is in the "${overflow.section}" section` : ''}. Make it fit (no fixed widths; let it wrap or stack).`,
    );
  } else {
    // BQ9: a hidden overflow still cuts words off at the screen's edge (a headline too big to wrap, or `whitespace-nowrap`).
    const clipped = await page.evaluate<{ text: string; section: string | null } | null>(`(() => {
      const limit = document.documentElement.clientWidth;
      // A scroller (a carousel) or a fixed layer (a closed slide-in menu) is off the screen on purpose.
      const offOnPurpose = (el) => {
        for (let at = el; at; at = at.parentElement) {
          const style = getComputedStyle(at);
          if (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.position === 'fixed') return true;
          if (style.visibility === 'hidden' || style.opacity === '0') return true;
        }
        return false;
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || !node.textContent.trim() || el.closest('[aria-hidden="true"]') || offOnPurpose(el)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (box.width > 0 && (box.right > limit + 2 || box.left < -2)) {
          return { text: node.textContent.trim().slice(0, 40), section: (${SECTION_OF})(el) };
        }
      }
      return null;
    })()`);
    if (clipped) {
      problems.push(
        `On phones "${clipped.text}"${clipped.section ? ` in "${clipped.section}"` : ''} runs past the edge of the 390 px screen and is cut off. Let it wrap (no \`whitespace-nowrap\` on long words) or make the type smaller on phones (e.g. \`text-4xl sm:text-5xl\`).`,
      );
    }
  }
  const menu = await page.evaluate<{
    links: number;
    visible: number;
    opened: number | null;
  }>(`(() => {
    const header = document.querySelector('header, nav');
    if (!header) return { links: 0, visible: 0, opened: null };
    const links = [...header.querySelectorAll('a[href^="/"]')];
    const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const visible = links.filter(shown).length;
    const toggle = header.querySelector('details');
    if (!toggle) return { links: links.length, visible, opened: null };
    toggle.open = true;
    return { links: links.length, visible, opened: links.filter(shown).length };
  })()`);
  if (menu.links > 1 && menu.visible <= 1 && (menu.opened ?? 0) <= 1) {
    problems.push(
      'On phones the menu can\'t be opened: its links are hidden and nothing shows them. Keep a menu button (the kit\'s <details className="navbar-menu">) that reveals them.',
    );
  }
  return problems;
}

/** A page of the site, or a record's page (`/shop/candle-1` for `/shop/:slug`). The third benchmark run, 2026-10-18,
 * reported a store's own product links as broken. */
export function pageExists(path: string, known: ReadonlySet<string>): boolean {
  if (known.has(path)) {
    return true;
  }
  const segments = path.split('/');
  return [...known].some((pattern) => {
    const parts = pattern.split('/');
    return (
      pattern.includes('/:') &&
      parts.length === segments.length &&
      parts.every((part, index) => part.startsWith(':') || part === segments[index])
    );
  });
}

/** Links to pages of this site that don't exist. */
async function linkProblems(page: Page, known: ReadonlySet<string>): Promise<string[]> {
  const hrefs = await page.evaluate<{ href: string; text: string; section: string | null }[]>(
    `[...document.querySelectorAll('a[href^="/"]')].map((a) => ({ href: a.getAttribute('href'), text: (a.textContent || '').trim().slice(0, 40), section: (${SECTION_OF})(a) }))`,
  );
  const broken = hrefs.filter(({ href }) => {
    const path = href.split(/[?#]/)[0] || '/';
    return !path.startsWith('/_') && !pageExists(path.replace(/\/$/, '') || '/', known);
  });
  return broken.length > 0
    ? [
        `Links to pages that don't exist: ${broken
          .slice(0, 5)
          .map(
            (link) =>
              `"${link.text || link.href}" → ${link.href}${link.section ? ` (in "${link.section}")` : ''}`,
          )
          .join('; ')}. Point them at a real page or remove them.`,
      ]
    : [];
}

/** Each contact form, filled in and sent: it must post its fields (caught by the check, so no lead is made). */
async function formProblems(
  page: Page,
  posts: string[],
  reload: () => Promise<unknown>,
): Promise<string[]> {
  const sections = await page.evaluate<(string | null)[]>(
    `[...document.querySelectorAll('form')].map((form) => (${SECTION_OF})(form))`,
  );
  const problems: string[] = [];
  for (const [index, section] of sections.entries()) {
    const where = section ? ` in "${section}"` : '';
    if (index > 0) {
      // eslint-disable-next-line no-await-in-loop -- the form before this one sent the page away
      await reload();
    }
    const form = page.locator('form').nth(index);
    const submit = form.locator('button[type="submit"], input[type="submit"], button:not([type])');
    // eslint-disable-next-line no-await-in-loop -- one form at a time, each waits for its own request
    if ((await submit.count()) === 0) {
      problems.push(`The form${where} has no send button.`);
      continue;
    }
    // Every field a visitor fills, filled; the honeypot stays empty.
    // eslint-disable-next-line no-await-in-loop
    await page.evaluate(`((form) => {
      for (const field of form.querySelectorAll('input, textarea, select')) {
        if (field.type === 'hidden' || field.name === 'company' || field.closest('[aria-hidden="true"]')) continue;
        if (field.tagName === 'SELECT') { if (field.options.length > 1) field.selectedIndex = 1; continue; }
        if (field.type === 'checkbox' || field.type === 'radio') { field.checked = true; continue; }
        field.value = field.type === 'email' ? 'check@example.com' : field.type === 'tel' ? '+15555550100' : field.type === 'number' ? '1' : field.type === 'date' ? '2030-01-15' : 'Site check';
      }
    })(document.querySelectorAll('form')[${index}])`);
    const before = posts.length;
    // eslint-disable-next-line no-await-in-loop
    await submit
      .first()
      .click({ timeout: FORM_TIMEOUT_MS })
      .catch(() => undefined);
    const deadline = Date.now() + FORM_TIMEOUT_MS;
    // eslint-disable-next-line no-await-in-loop
    while (posts.length === before && Date.now() < deadline) await page.waitForTimeout(100);
    if (posts.length === before) {
      problems.push(
        `The form${where} sends nothing when filled in and submitted (a disabled button, a required field visitors can't fill, or no action). Use the kit's <LeadForm>.`,
      );
    }
  }
  return problems;
}

/** axe-core's serious and critical problems (contrast, missing labels and names…), the five biggest. */
async function accessibilityProblems(page: Page, axe: string): Promise<string[]> {
  await page.addScriptTag({ content: axe });
  const violations = await page.evaluate<AxeViolation[]>(
    `axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] }, resultTypes: ['violations'] }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => ({ target: n.target })) })))`,
  );
  return violations
    .filter((violation) => SERIOUS.has(violation.impact ?? ''))
    .toSorted((a, b) => b.nodes.length - a.nodes.length)
    .slice(0, 5)
    .map(
      (violation) =>
        `Accessibility (${violation.id}): ${violation.help}, e.g. ${violation.nodes
          .map((node) => node.target.join(' '))
          .slice(0, 2)
          .join(', ')}.`,
    );
}
