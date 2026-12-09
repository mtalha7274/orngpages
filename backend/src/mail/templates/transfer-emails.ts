import { renderEmailLayout } from './base-layout';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export function transferInvitationEmail(project: string, sender: string, url: string) {
  return renderEmailLayout({
    previewText: 'You have been invited to own a project.',
    heading: 'A project is waiting for you',
    paragraphs: [
      `${escape(sender)} invited you to take ownership of <strong>${escape(project)}</strong>.`,
      'The project, chats, data, domains, secrets and payment connections move together. Your plan needs capacity if the project is live. Credits and subscriptions stay with their accounts.',
      'Sign in or create an account with this email address, then review and accept. This invitation expires in seven days.',
    ],
    cta: { label: 'Review invitation', url },
    footerNote: 'If you were not expecting this invitation, you can ignore it.',
  });
}
export function transferCompleteEmail(project: string, recipient: string) {
  return renderEmailLayout({
    previewText: 'The project transfer is complete.',
    heading: 'Project ownership transferred',
    paragraphs: [
      `<strong>${escape(project)}</strong> now belongs to ${escape(recipient)}.`,
      'The previous owner no longer has access. Credits and subscriptions remain with their original accounts.',
    ],
  });
}
