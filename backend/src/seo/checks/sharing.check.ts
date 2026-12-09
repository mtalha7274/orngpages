import { firstContentImage } from '../render/search-files';
import type { SeoCheck } from './types';

/** A picture when the site is shared (chats, social posts). */
export const sharingCheck: SeoCheck = {
  id: 'sharing',
  run: ({ manifest, pages }) => {
    const home = manifest.pages.find((page) => page.path === '/');
    if (!home || home.ogImage || firstContentImage(pages['/'] ?? '', 'https://site')) return [];
    return [
      {
        id: 'share-image-missing',
        impact: 'low',
        title: 'No picture when your site is shared',
        detail: 'Links shared in chats and posts show a preview image; yours has none.',
        page: '/',
        fix: {
          kind: 'ai',
          message: 'Add a share image to the home page: a photo of our work or our place.',
        },
      },
    ];
  },
};
