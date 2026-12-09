import type { SeoFinding } from '@repo/shared';
import { pageName, type SeoCheck, searchPages } from './types';

/** The two lines under a result's headline: present, each page's own. */
export const descriptionsCheck: SeoCheck = {
  id: 'descriptions',
  run: ({ manifest }) => {
    const findings: SeoFinding[] = [];
    const pages = searchPages(manifest);
    const missing = pages.filter((page) => !page.description?.trim());
    if (missing.length > 0) {
      findings.push({
        id: `description-missing:${missing.map((page) => page.path).join(',')}`,
        impact: 'medium',
        title:
          missing.length === 1
            ? `The ${pageName(missing[0]!)} has no search description`
            : `${missing.length} pages have no search description`,
        detail: 'Google then picks some text from the page, which is often not the best part.',
        page: missing.length === 1 ? missing[0]!.path : undefined,
        fix: {
          kind: 'ai',
          message: `Write a search description (under 155 characters) for ${missing.map((page) => page.path).join(', ')}: what the page offers and where we work.`,
        },
      });
    }
    const byDescription = new Map<string, string[]>();
    for (const page of pages) {
      const key = page.description?.trim().toLowerCase();
      if (key) byDescription.set(key, [...(byDescription.get(key) ?? []), page.path]);
    }
    for (const paths of byDescription.values()) {
      if (paths.length > 1) {
        findings.push({
          id: `description-duplicate:${paths.join(',')}`,
          impact: 'low',
          title: `${paths.length} pages share one description`,
          detail: `${paths.join(', ')} show the same text on Google.`,
          fix: {
            kind: 'ai',
            message: `Give ${paths.join(', ')} each their own search description.`,
          },
        });
      }
    }
    for (const page of pages) {
      if ((page.description?.length ?? 0) > 170) {
        findings.push({
          id: `description-long:${page.path}`,
          impact: 'low',
          title: `The ${pageName(page)} description is long`,
          detail: 'Google shows about 155 characters, so the end gets cut off.',
          page: page.path,
          fix: {
            kind: 'ai',
            message: `Shorten the search description of ${page.path} to under 155 characters.`,
          },
        });
      }
    }
    return findings;
  },
};
