import type { RenderAsset, SiteSettings } from '@repo/shared';
import { resolveImage } from '../primitives/ResponsiveImage';

const SCHEMA_DAYS = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
} as const;

/** schema.org LocalBusiness built from the business details (F3.6.4). */
export function buildLocalBusinessJsonLd(
  settings: SiteSettings,
  siteUrl: string,
  assets: Readonly<Record<string, RenderAsset>>,
): Record<string, unknown> {
  const logo = settings.logo ? resolveImage(settings.logo, assets)?.src : undefined;
  const sameAs = Object.values(settings.socials).filter((url): url is string => Boolean(url));
  const openingHours = (settings.hours ?? [])
    .filter((entry) => !entry.closed && entry.open && entry.close)
    .map((entry) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: `https://schema.org/${SCHEMA_DAYS[entry.day]}`,
      opens: entry.open,
      closes: entry.close,
    }));

  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: settings.businessName,
    url: `${siteUrl}/`,
    ...(settings.tagline ? { description: settings.tagline } : {}),
    ...(settings.phone ? { telephone: settings.phone } : {}),
    ...(settings.email ? { email: settings.email } : {}),
    ...(logo ? { logo, image: logo } : {}),
    ...(settings.address
      ? {
          address: {
            '@type': 'PostalAddress',
            streetAddress: [settings.address.line1, settings.address.line2]
              .filter(Boolean)
              .join(', '),
            addressLocality: settings.address.city,
            addressRegion: settings.address.region,
            postalCode: settings.address.postalCode,
            addressCountry: settings.address.country,
          },
        }
      : {}),
    ...(settings.serviceArea ? { areaServed: settings.serviceArea } : {}),
    ...(openingHours.length > 0 ? { openingHoursSpecification: openingHours } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
}
