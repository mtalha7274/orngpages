import {
  AddressSchema,
  OpeningHoursSchema,
  PhoneSchema,
  type SiteSettings,
  type SocialNetwork,
} from '@repo/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import { z } from 'zod';
import { extractPageInfo, fetchPublicPage, LinkError } from '../chat/links/link-reader';
import { lockProject } from '../database/lock-project';
import { withTx } from '../database/with-tx';
import { REDIS_CLIENT } from '../redis/redis.module';
import {
  collectImages,
  extractFacts,
  pageMarkdown,
  rankPages,
  readPage,
  type ReadPage,
  type SiteFacts,
  sitemapLocations,
  THIN_PAGE_CHARS,
  TOTAL_TEXT_CAP,
} from './site-reader';

const HOME_MAX_BYTES = 5_000_000;
const MORE_PAGES = 5;
const CONCURRENCY = 3;
const BUDGET_MS = 20_000;
const CACHE_SECONDS = 60 * 60;
/** I5.1: real fetches, not cached repeats. */
const PER_SITE_PER_HOUR = 1;
const PER_ACCOUNT_PER_DAY = 3;

export interface SiteImport {
  url: string;
  host: string;
  facts: SiteFacts;
  pages: { url: string; title: string | null; content: string }[];
  images: { url: string; alt: string; page: string }[];
  colors: string[];
  warnings: string[];
  pagesRead: number;
  ms: number;
}

export class SiteImportError extends Error {
  constructor(
    readonly code: 'RATE_LIMITED' | 'UNREADABLE',
    message: string,
  ) {
    super(message);
  }
}

function hostOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./, '');
}

/**
 * SITE-IMPORT-PLAN I1/I4/I5: reads an owner's old website (home page plus up to five more), and fills the
 * business details the owner hasn't set yet. Plain fetches through the SSRF-guarded `fetchPublicPage`; no AI call
 * and no browser (JavaScript-built sites come back thin and say so in `warnings`, I1.6/I2 later). Photos are listed
 * but not imported yet (I3).
 */
@Injectable()
export class SiteImporterService {
  private readonly logger = new Logger(SiteImporterService.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** Reads the site, from cache when this project read the same address in the last hour. */
  async import(projectId: string, userId: string, url: string): Promise<SiteImport> {
    const normalized = new URL(url).toString();
    const cacheKey = `site-import:result:${projectId}:${normalized}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached) as SiteImport;
    }
    await this.assertWithinLimits(projectId, userId);
    const result = await this.read(normalized);
    await this.redis.set(cacheKey, JSON.stringify(result), 'EX', CACHE_SECONDS);
    // I5.4: how imports go, so we know how often the browser fallback (I2) would be needed.
    this.logger.log(
      `site_import.done host=${result.host} pages=${result.pagesRead} photos=${result.images.length} facts=${Object.keys(result.facts.sources).join(',') || 'none'} thin=${result.warnings.some((warning) => warning.startsWith('Thin'))} ms=${result.ms}`,
    );
    return result;
  }

  /** I5.1: one real import per site per hour, three per account per day, so this can't be used as a free crawler. */
  private async assertWithinLimits(projectId: string, userId: string): Promise<void> {
    const siteKey = `site-import:site:${projectId}`;
    const accountKey = `site-import:account:${userId}`;
    const [siteCount, accountCount] = await Promise.all([
      this.redis.incr(siteKey),
      this.redis.incr(accountKey),
    ]);
    if (siteCount === 1) {
      await this.redis.expire(siteKey, 60 * 60);
    }
    if (accountCount === 1) {
      await this.redis.expire(accountKey, 24 * 60 * 60);
    }
    if (siteCount > PER_SITE_PER_HOUR || accountCount > PER_ACCOUNT_PER_DAY) {
      throw new SiteImportError(
        'RATE_LIMITED',
        siteCount > PER_SITE_PER_HOUR
          ? 'This site was read from another website less than an hour ago.'
          : 'Websites can be read three times a day per account.',
      );
    }
  }

  async read(url: string): Promise<SiteImport> {
    const started = Date.now();
    const deadline = started + BUDGET_MS;
    const warnings: string[] = [];

    let home: Awaited<ReturnType<typeof fetchPublicPage>>;
    try {
      home = await fetchPublicPage(url, { maxBytes: HOME_MAX_BYTES });
    } catch (error) {
      throw new SiteImportError(
        'UNREADABLE',
        error instanceof LinkError ? error.message : "Couldn't open that website.",
      );
    }
    if (home.html === null) {
      throw new SiteImportError('UNREADABLE', "That link isn't a web page.");
    }
    const homeUrl = home.finalUrl;
    const homePage = readPage(home.html, homeUrl);

    const fromSitemap = await this.sitemapPages(homeUrl, deadline);
    const candidates = [...fromSitemap.map((href) => ({ href, text: '' })), ...homePage.links];
    const more = rankPages(homeUrl, candidates, MORE_PAGES);
    const pages: ReadPage[] = [homePage];
    for (let index = 0; index < more.length && Date.now() < deadline; index += CONCURRENCY) {
      // Batches one after another: at most three requests at once against an owner's small site.
      // eslint-disable-next-line no-await-in-loop
      const batch = await Promise.all(
        more.slice(index, index + CONCURRENCY).map(async (pageUrl) => {
          try {
            const fetched = await fetchPublicPage(pageUrl, { maxBytes: HOME_MAX_BYTES });
            return fetched.html ? readPage(fetched.html, fetched.finalUrl) : null;
          } catch {
            warnings.push(`Couldn't open ${new URL(pageUrl).pathname}`);
            return null;
          }
        }),
      );
      pages.push(...batch.filter((page): page is ReadPage => page !== null));
    }

    for (const page of pages) {
      if (page.textLength < THIN_PAGE_CHARS) {
        // I1.6: a site built in the browser sends almost no text; the browser fallback (I2) isn't built yet.
        warnings.push(
          `Thin page (little text, may be built with JavaScript): ${new URL(page.url).pathname}`,
        );
      }
    }
    const facts = extractFacts(pages, homeUrl);
    if (Object.keys(facts.sources).length === 0) {
      warnings.push('No business details (phone, email, address, hours) found');
    }
    let budget = TOTAL_TEXT_CAP;
    const content = pages.map((page) => {
      const markdown = pageMarkdown(page, Math.min(budget, 2_500));
      budget = Math.max(0, budget - markdown.length);
      return { url: page.url, title: page.title, content: markdown };
    });
    return {
      url: homeUrl,
      host: hostOf(homeUrl),
      facts,
      pages: content.filter((page) => page.content.length > 0),
      images: collectImages(pages).map(({ url: imageUrl, alt, page }) => ({
        url: imageUrl,
        alt,
        page,
      })),
      colors: extractPageInfo(home.html).pageColors,
      warnings,
      pagesRead: pages.length,
      ms: Date.now() - started,
    };
  }

  /** I1.2: the site's own page list, when it publishes one (WordPress SEO plugins, Wix and Squarespace do). */
  private async sitemapPages(homeUrl: string, deadline: number): Promise<string[]> {
    if (Date.now() >= deadline) {
      return [];
    }
    try {
      const root = await fetchPublicPage(new URL('/sitemap.xml', homeUrl).toString());
      if (!root.html) {
        return [];
      }
      const { pages, sitemaps } = sitemapLocations(root.html);
      if (pages.length > 0) {
        return pages.slice(0, 200);
      }
      // A sitemap index: the pages' own sitemap, not posts or products.
      const child = sitemaps.find((loc) => /page/i.test(loc)) ?? sitemaps[0];
      if (!child || Date.now() >= deadline) {
        return [];
      }
      const nested = await fetchPublicPage(child);
      return nested.html ? sitemapLocations(nested.html).pages.slice(0, 200) : [];
    } catch {
      return [];
    }
  }

  /**
   * I4.2: fills the business details the owner hasn't set from what the old site says, never overwriting. Each
   * value is checked against the settings schema first, so a malformed fact is skipped, not saved.
   */
  async fillEmptySettings(projectId: string, facts: SiteFacts): Promise<string[]> {
    return withTx(this.dataSource, async (manager) => {
      const project = await lockProject(manager, projectId);
      const current: SiteSettings = project.siteSettings;
      const next: SiteSettings = { ...current, socials: { ...current.socials } };
      const filled: string[] = [];
      if (!current.phone && facts.phone && PhoneSchema.safeParse(facts.phone).success) {
        next.phone = facts.phone;
        filled.push('phone');
      }
      if (!current.email && facts.email && z.email().safeParse(facts.email).success) {
        next.email = facts.email;
        filled.push('email');
      }
      if (!current.address && facts.address) {
        const address = AddressSchema.safeParse({
          line1: facts.address.line1,
          city: facts.address.city,
          region: facts.address.region,
          postalCode: facts.address.postalCode,
          country: facts.address.country ?? undefined,
        });
        if (address.success) {
          next.address = address.data;
          filled.push('address');
        }
      }
      if (!current.hours?.length && facts.hours.length > 0) {
        const hours = z.array(OpeningHoursSchema).max(7).safeParse(facts.hours);
        if (hours.success) {
          next.hours = hours.data;
          filled.push('hours');
        }
      }
      for (const [network, link] of Object.entries(facts.socials) as [SocialNetwork, string][]) {
        if (
          !next.socials[network] &&
          link.startsWith('https://') &&
          z.url().safeParse(link).success
        ) {
          next.socials[network] = link;
          filled.push(network);
        }
      }
      if (filled.length > 0) {
        project.siteSettings = next;
        await manager.save(project);
      }
      return filled;
    });
  }
}
