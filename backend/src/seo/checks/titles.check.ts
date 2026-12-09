import type { SeoFinding } from '@repo/shared';
import { pageName, type SeoCheck, searchPages } from './types';

/** Titles Google shows as the result's headline: one per page, its own, with the business name. */
export const titlesCheck: SeoCheck = {
  id: 'titles',
  run: ({ manifest, settings }) => {
    const findings: SeoFinding[] = [];
    const pages = searchPages(manifest);
    const byTitle = new Map<string, string[]>();
    for (const page of pages) {
      const key = page.title.trim().toLowerCase();
      byTitle.set(key, [...(byTitle.get(key) ?? []), page.path]);
    }
    for (const [title, paths] of byTitle) {
      if (paths.length > 1) {
        findings.push({
          id: `title-duplicate:${title}`,
          impact: 'medium',
          title: `${paths.length} pages have the same title`,
          detail: `${paths.join(', ')} all show "${title}" on Google, so it can't tell them apart.`,
          fix: {
            kind: 'ai',
            message: `Give the pages ${paths.join(', ')} each their own search title that says what that page is about.`,
          },
        });
      }
    }
    const name = (settings.businessName || manifest.name).trim().toLowerCase();
    const home = pages.find((page) => page.path === '/');
    if (home && name && !home.title.toLowerCase().includes(name)) {
      findings.push({
        id: 'title-no-name:/',
        impact: 'low',
        title: 'The home page title leaves out your business name',
        detail: 'People searching for your name should see it in the result.',
        page: '/',
        fix: {
          kind: 'ai',
          message: `Rewrite the home page's search title to include "${settings.businessName || manifest.name}" and what we do.`,
        },
      });
    }
    for (const page of pages) {
      // A hint, not a fail: Google cuts long titles; non-Latin scripts are left alone.
      if (page.title.length > 65 && /^[\p{Script=Latin}\p{N}\p{P}\s|&-]+$/u.test(page.title)) {
        findings.push({
          id: `title-long:${page.path}`,
          impact: 'low',
          title: `The ${pageName(page)} title is long`,
          detail: `Google shows about 60 characters; this one has ${page.title.length}.`,
          page: page.path,
          fix: {
            kind: 'ai',
            message: `Shorten the search title of ${page.path} to under 60 characters, keeping the main words first.`,
          },
        });
      }
    }
    return findings;
  },
};
