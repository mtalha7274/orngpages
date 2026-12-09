import type { SiteSettings } from '@repo/shared';

const DAY_NAMES = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
} as const;

/**
 * An OrngPages project's business details (phone, email, address, hours) as one text page for OrngBot's memory. Null
 * when there's nothing to say.
 */
export function businessText(settings: SiteSettings, siteUrl: string): string | null {
  const lines: string[] = [];
  if (settings.phone) lines.push(`Phone: ${settings.phone}`);
  if (settings.email) lines.push(`Email: ${settings.email}`);
  const address = settings.address;
  if (address) {
    lines.push(
      `Address: ${[address.line1, address.line2, address.city, `${address.region} ${address.postalCode}`, address.country].filter(Boolean).join(', ')}`,
    );
  }
  if (settings.serviceArea) lines.push(`Service area: ${settings.serviceArea}`);
  for (const day of settings.hours ?? []) {
    lines.push(
      `${DAY_NAMES[day.day]}: ${day.closed ? 'closed' : `${day.open ?? ''} to ${day.close ?? ''}`}`,
    );
  }
  if (settings.bookingUrl) lines.push(`Book online: ${settings.bookingUrl}`);
  if (lines.length === 0) return null;
  lines.push(`Website: ${siteUrl}`);
  return `## Contact details and opening hours\n\n${lines.join('\n')}`;
}

/** A rendered page made small before sending: scripts, styles, inline SVG and comments carry no answers. */
export function slimHtml(html: string): string {
  return html
    .replaceAll(/<script\b[\s\S]*?<\/script>/gi, '')
    .replaceAll(/<style\b[\s\S]*?<\/style>/gi, '')
    .replaceAll(/<svg\b[\s\S]*?<\/svg>/gi, '')
    .replaceAll(/<!--[\s\S]*?-->/g, '')
    .replaceAll(/\s{2,}/g, ' ');
}

/** The page's `<title>`, without the "| Business" tail. */
export function titleOf(html: string, fallback: string): string {
  const raw = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  const title = raw?.split(/\s[|–-]\s/)[0]?.trim();
  return (title || fallback).slice(0, 120);
}
