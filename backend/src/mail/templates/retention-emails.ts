import { renderEmailLayout, type RenderedEmail } from './base-layout';

/** Project names are the owner's own text. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function listOf(names: string[]): string {
  const shown = names.slice(0, 5).map((name) => `<strong>${escapeHtml(name)}</strong>`);
  const more = names.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
}

/**
 * OFFER-PLAN OF7.2: a reminder before projects are deleted, because a plan ended (90 days on) or a Free account was
 * inactive (12 months). The account and its pack credits stay either way.
 */
export function projectDeletionNoticeTemplate(input: {
  reason: 'plan_ended' | 'inactive';
  days: number;
  deleteOn: string;
  projectNames: string[];
  actionUrl: string;
  exportUrl: string;
  /** CODE-EXPORT-PLAN CE3.5: each project's Code view, where Download is (`<APP_URL>/projects/<id>/code`). */
  codeLinks?: { name: string; url: string }[];
}): RenderedEmail & { subject: string } {
  const what = input.projectNames.length === 1 ? 'Your project' : 'Your projects';
  const subject = `${what} will be deleted in ${input.days} day${input.days === 1 ? '' : 's'}`;
  const why =
    input.reason === 'plan_ended'
      ? 'Your plan ended. Your live project stays online on Free, and we keep the others for 90 days.'
      : "You haven't signed in for almost a year, and on the Free plan we keep projects for 12 months without activity.";
  const keep =
    input.reason === 'plan_ended'
      ? 'Choose a plan before then and everything comes back as it was, live projects included.'
      : 'Sign in before then and they stay.';
  return {
    subject,
    ...renderEmailLayout({
      previewText: `${listOf(input.projectNames).replace(/<[^>]+>/g, '')} on ${input.deleteOn}.`,
      heading: subject,
      paragraphs: [
        `${why} On <strong>${input.deleteOn}</strong> we'll delete ${listOf(input.projectNames)}, with their files, leads, app data and chats.`,
        keep,
        `Your account and any credits you bought stay. You can also <a href="${input.exportUrl}">download your data</a> first.`,
        ...(input.codeLinks && input.codeLinks.length > 0
          ? [
              `Your sites' code is yours to keep, too: open ${input.codeLinks
                .slice(0, 5)
                .map((link) => `<a href="${link.url}">${escapeHtml(link.name)}</a>`)
                .join(', ')} and choose Download in the Code view.`,
            ]
          : []),
      ],
      cta: {
        label: input.reason === 'plan_ended' ? 'Choose a plan' : 'Sign in',
        url: input.actionUrl,
      },
    }),
  };
}
