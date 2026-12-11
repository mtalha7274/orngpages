import { renderEmailLayout } from './base-layout';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

/**
 * SELF-HOSTED-TO-HOSTED S11: a project file with people's data in it (leads, visitors' accounts and uploads,
 * records) was made. The owner hears at once, so an export they didn't make doesn't go unnoticed.
 */
export function packageExportedEmail(project: string, when: Date, url: string) {
  return renderEmailLayout({
    previewText: 'A project file with your customers’ data was made.',
    heading: 'Your project was exported',
    paragraphs: [
      `A project file of <strong>${escape(project)}</strong> was made on ${escape(when.toUTCString())}, with your customers’ data: leads, visitors’ accounts and uploads, and records.`,
      'The file is encrypted. It opens only with the passphrase that was shown once when it was made.',
      'If this wasn’t you, change your password now and check the devices signed in to your account.',
    ],
    cta: { label: 'Open the project’s settings', url },
  });
}

/** OS6.5: an import finished; the project is in the account, unpublished. */
export function packageImportedEmail(project: string, url: string, notes: readonly string[]) {
  return renderEmailLayout({
    previewText: 'Your project moved in.',
    heading: 'Your project moved in',
    paragraphs: [
      `<strong>${escape(project)}</strong> is in your account now. It isn’t published yet: look it over, then publish it when you’re ready.`,
      ...notes.slice(0, 5).map(escape),
    ],
    cta: { label: 'Open the project', url },
  });
}
