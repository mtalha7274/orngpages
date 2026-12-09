import type { SiteSettings } from '../../site-settings';
import type { Cta } from '../primitives';

export function telTarget(phone: string): string {
  return `tel:${phone.replaceAll(/[^\d+]/g, '')}`;
}

/** The most useful call to action we can build from the business facts. */
export function primaryCtaFor(settings: SiteSettings): Cta {
  if (settings.phone) {
    return { label: 'Call now', target: telTarget(settings.phone) };
  }
  if (settings.bookingUrl) {
    return { label: 'Book now', target: settings.bookingUrl };
  }
  return { label: 'Get in touch', target: 'section:@contact-form' };
}
