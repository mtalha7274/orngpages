import type { SeoCheck } from './types';

/** The site can't be found at all: hidden from search engines, or not live yet. */
export const visibilityCheck: SeoCheck = {
  id: 'visibility',
  run: ({ search, published }) => [
    ...(published
      ? []
      : [
          {
            id: 'not-published',
            impact: 'high' as const,
            title: "Your site isn't on the internet yet",
            detail: 'Google can only find it once it’s published.',
            fix: { kind: 'publish' as const },
          },
        ]),
    ...(search.hidden
      ? [
          {
            id: 'hidden',
            impact: 'high' as const,
            title: 'Your site is hidden from search engines',
            detail: 'Every page tells Google and the others not to list it.',
            fix: { kind: 'show-in-search' as const },
          },
        ]
      : []),
  ],
};
