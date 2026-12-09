import { PRODUCT_NAME } from '@repo/shared';
import { renderEmailLayout, type RenderedEmail } from './base-layout';

const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * SECURITY-FIXES-PLAN SF2.3, SF2.4: to our team (`ADMIN_EMAIL`) about a visitor's report: at most one a site an hour,
 * and an urgent one when three different visitors report a site in a day. Reports never take a site down by themselves.
 */
export function abuseReportTemplate(input: {
  urgent: boolean;
  host: string;
  siteName: string | null;
  reason: string;
  details: string;
  reportsToday: number;
  held: boolean;
  adminUrl: string;
}): RenderedEmail & { subject: string } {
  const site = input.siteName
    ? `${escape(input.siteName)} (${escape(input.host)})`
    : escape(input.host);
  return {
    subject: input.urgent
      ? `[${PRODUCT_NAME}] Urgent: ${input.reportsToday} reports about ${input.host} today`
      : `[${PRODUCT_NAME}] A site was reported: ${input.host}`,
    ...renderEmailLayout({
      previewText: `${input.reason}: ${input.details.slice(0, 80) || 'no details'}`,
      heading: input.urgent ? 'Several visitors reported a site' : 'A site was reported',
      paragraphs: [
        input.urgent
          ? `<strong>${site}</strong> was reported by ${input.reportsToday} different visitors today. It stays up until you decide.`
          : `A visitor reported <strong>${site}</strong>.`,
        `Reason: ${escape(input.reason)}.${input.details ? ` They wrote: "${escape(input.details.slice(0, 600))}"` : ''}`,
        input.held
          ? 'The scam check had flagged this site before, so it is now held: new publishes wait for your review. Its live version is unchanged.'
          : '',
      ].filter(Boolean),
      cta: { label: 'Open reports', url: input.adminUrl },
    }),
  };
}
