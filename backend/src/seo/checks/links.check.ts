import type { SeoCheck } from './types';

/** Addresses people asked for that don't exist (from Analytics): old links, typos, a moved site. */
export const linksCheck: SeoCheck = {
  id: 'links',
  run: ({ brokenLinks }) =>
    brokenLinks.slice(0, 5).map((link) => ({
      id: `broken:${link.path}`,
      impact: 'medium' as const,
      title: `${link.path} doesn't exist`,
      detail: `Visitors asked for it ${link.hits} time${link.hits === 1 ? '' : 's'} in the last 30 days and saw "page not found".`,
      page: link.path,
      fix: { kind: 'redirect' as const, fromPath: link.path },
    })),
};
