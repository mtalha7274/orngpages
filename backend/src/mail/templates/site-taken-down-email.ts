import { renderEmailLayout, type RenderedEmail } from './base-layout';

const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** SECURITY-FIXES-PLAN SF1.7: to the owner when our team takes a site down (before this, nobody was told). */
export function siteTakenDownTemplate(input: {
  siteName: string;
  supportEmail: string;
}): RenderedEmail & { subject: string } {
  const support = escape(input.supportEmail);
  return {
    subject: 'Your site was taken down',
    ...renderEmailLayout({
      previewText: `${input.siteName} is offline and can't be published again.`,
      heading: 'Your site was taken down',
      paragraphs: [
        `We took <strong>${escape(input.siteName)}</strong> offline because it breaks our acceptable use policy. It can't be published again.`,
        `Your project and its files are still in your account. If you think this is a mistake, write to <a href="mailto:${support}">${support}</a> and we'll look at it again.`,
      ],
    }),
  };
}
