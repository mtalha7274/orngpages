import type { SeoFinding } from '@repo/shared';
import { pageName, type SeoCheck, searchPages, visibleText } from './types';

/** What's on each page: one main heading, images described, enough words for Google to know what it's about. */
export const contentCheck: SeoCheck = {
  id: 'content',
  run: ({ manifest, pages }) => {
    const findings: SeoFinding[] = [];
    for (const page of searchPages(manifest)) {
      const html = pages[page.path];
      if (!html) continue;
      const headings = (html.match(/<h1\b/gi) ?? []).length;
      if (headings === 0) {
        findings.push({
          id: `h1-missing:${page.path}`,
          impact: 'medium',
          title: `The ${pageName(page)} has no main heading`,
          detail: 'One clear heading at the top tells Google what the page is about.',
          page: page.path,
          fix: {
            kind: 'ai',
            message: `Give ${page.path} one main heading (h1) that says what the page is about.`,
          },
        });
      } else if (headings > 1) {
        findings.push({
          id: `h1-many:${page.path}`,
          impact: 'low',
          title: `The ${pageName(page)} has ${headings} main headings`,
          detail: 'One main heading per page is clearer; the rest can be subheadings.',
          page: page.path,
          fix: {
            kind: 'ai',
            message: `Keep one main heading (h1) on ${page.path} and make the others subheadings (h2).`,
          },
        });
      }
      const unlabeled = (html.match(/<img\b(?![^>]*\balt="[^"]+")[^>]*>/gi) ?? []).length;
      if (unlabeled > 0) {
        findings.push({
          id: `alt-missing:${page.path}`,
          impact: 'medium',
          title: `${unlabeled} image${unlabeled === 1 ? '' : 's'} on the ${pageName(page)} ${unlabeled === 1 ? 'has' : 'have'} no description`,
          detail: 'Alt text tells Google (and people using screen readers) what a photo shows.',
          page: page.path,
          fix: {
            kind: 'ai',
            message: `Add short, specific alt text to every image on ${page.path}.`,
          },
        });
      }
      if (page.path === '/') {
        const words = visibleText(html).split(' ').filter(Boolean).length;
        if (words < 120) {
          findings.push({
            id: 'thin:/',
            impact: 'low',
            title: 'The home page has little text',
            detail: `About ${words} words. A few sentences about what you do and where help Google match searches.`,
            page: '/',
            fix: {
              kind: 'ai',
              message:
                'Add a short paragraph to the home page about what we do, for whom and where.',
            },
          });
        }
      }
    }
    return findings;
  },
};
