import { renderEmailLayout, type RenderedEmail } from './base-layout';

const escape = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** SECURITY-FIXES-PLAN SF1.7: to the owner, once our team approved a site the scam check held. */
export function siteLiveTemplate(input: {
  siteName: string;
  url: string;
}): RenderedEmail & { subject: string } {
  return {
    subject: 'Your site is live',
    ...renderEmailLayout({
      previewText: `${input.siteName} is live.`,
      heading: 'Your site is live',
      paragraphs: [
        `Thanks for waiting. We finished reviewing <strong>${escape(input.siteName)}</strong> and it's now live for everyone.`,
        'Share the link with your customers. Your next changes publish as usual.',
      ],
      cta: { label: 'Open your site', url: input.url },
    }),
  };
}
