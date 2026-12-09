import type { SeoCheck } from './types';

/** Older sites' privacy pages still say WhatsApp taps are counted (AS2.11 stopped that). Never edited silently. */
export const privacyCheck: SeoCheck = {
  id: 'privacy',
  run: ({ files }) => {
    const privacy = [...files].find(
      ([path, content]) => /^src\/pages\/Privacy/i.test(path) && /whatsapp/i.test(content),
    );
    return privacy
      ? [
          {
            id: 'privacy-outdated',
            impact: 'low' as const,
            title: 'Your privacy page needs an update',
            detail: 'It says taps on WhatsApp links are counted. They aren’t any more.',
            fix: {
              kind: 'ai' as const,
              message:
                'Update the privacy page: we count visits without cookies and count taps on our phone number, but not WhatsApp taps.',
            },
          },
        ]
      : [];
  },
};
