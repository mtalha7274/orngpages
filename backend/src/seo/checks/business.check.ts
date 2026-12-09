import type { SeoFinding } from '@repo/shared';
import type { SeoCheck } from './types';

/** The facts Google shows for a local business (apps are left alone). */
export const businessCheck: SeoCheck = {
  id: 'business',
  run: ({ settings, kind, pages }) => {
    if (kind === 'app') return [];
    const findings: SeoFinding[] = [];
    if (!settings.phone) {
      findings.push({
        id: 'phone-missing',
        impact: 'medium',
        title: 'No phone number in your business details',
        detail: 'Google shows it in results and on Maps, and people tap to call.',
        fix: { kind: 'ai', message: 'Add my phone number to the business details and the footer.' },
      });
    }
    if (!settings.address && !settings.serviceArea) {
      findings.push({
        id: 'area-missing',
        impact: 'medium',
        title: 'No address or service area',
        detail: 'Searches like "near me" match businesses that say where they work.',
        fix: {
          kind: 'ai',
          message:
            'Add where we work (our address or the areas we serve) to the business details and the site.',
        },
      });
    }
    if (!settings.hours?.length) {
      findings.push({
        id: 'hours-missing',
        impact: 'low',
        title: 'No opening hours',
        detail: 'Google shows "Open now" only when it knows your hours.',
        fix: { kind: 'ai', message: 'Add our opening hours to the business details.' },
      });
    }
    // The footer should carry the same name and phone as the business details (Google compares them).
    const home = pages['/'] ?? '';
    const digits = settings.phone?.replaceAll(/\D/g, '').slice(-7);
    if (digits && home && !home.replaceAll(/\D/g, '').includes(digits)) {
      findings.push({
        id: 'phone-not-on-page',
        impact: 'low',
        title: 'Your phone number isn’t on the home page',
        detail: 'Showing the same name and number everywhere helps Google trust them.',
        page: '/',
        fix: { kind: 'ai', message: 'Show our phone number in the footer of every page.' },
      });
    }
    return findings;
  },
};
