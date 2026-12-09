import type { SitePage } from '@repo/shared';

/** The store's per-buyer steps: useless as a search result, so never indexed or in the sitemap. `/shop` stays. */
const BUYER_STEPS = new Set(['/cart', '/checkout', '/order']);

export function isBuyerStep(path: string): boolean {
  return BUYER_STEPS.has(path);
}

/** ANALYTICS-SEO-PLAN AS1.3: whether a page belongs in search: public, one address each, not a buyer's step. */
export function belongsInSearch(page: Pick<SitePage, 'path' | 'access'>): boolean {
  return (
    !page.path.includes(':') &&
    (!page.access || page.access === 'public') &&
    !isBuyerStep(page.path)
  );
}
