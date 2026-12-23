import { renderEmailLayout, type RenderedEmail } from './base-layout';

/**
 * EXTERNAL-BACKEND-PLAN EB6.3: the sign-in emails of an app on its owner's Supabase, in the business's name and look
 * (never ours). Only our own words, the app's name, and a link or code: nothing a caller could write a message with.
 */
export type VisitorAuthEmailKind =
  | 'sign-in'
  | 'confirm'
  | 'invite'
  | 'recovery'
  | 'new-email'
  | 'old-email'
  | 'code'
  | 'password-changed'
  | 'email-changed';

export interface VisitorAuthEmailInput {
  kind: VisitorAuthEmailKind;
  appName: string;
  /** The site's address, when we serve it: a stranger's app name alone says little about who wrote. */
  host?: string | null;
  /** Opens the app, signed in. */
  url: string | null;
  /** To type in the app. */
  code: string | null;
}

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

interface Words {
  subject: (app: string) => string;
  heading: string;
  /** With a button to press. */
  link: string;
  button: string;
  /** With only a code to type. */
  code: string;
}

const WORDS: Record<VisitorAuthEmailKind, Words> = {
  'sign-in': {
    subject: (app) => `Sign in to ${app}`,
    heading: 'Sign in',
    link: 'Press the button to sign in. It also confirms this email address is yours.',
    button: 'Sign in',
    code: 'Type this code to sign in.',
  },
  confirm: {
    subject: (app) => `Confirm your email for ${app}`,
    heading: 'Confirm your email',
    link: 'Press the button to confirm this email address and finish signing up.',
    button: 'Confirm my email',
    code: 'Type this code to confirm your email address and finish signing up.',
  },
  invite: {
    subject: (app) => `You’re invited to ${app}`,
    heading: 'You’re invited',
    link: 'Press the button to accept and open your account.',
    button: 'Accept the invitation',
    code: 'Type this code to accept and open your account.',
  },
  recovery: {
    subject: (app) => `Choose a new password for ${app}`,
    heading: 'Choose a new password',
    link: 'Press the button to sign in and choose a new password.',
    button: 'Choose a new password',
    code: 'Type this code to choose a new password.',
  },
  'new-email': {
    subject: (app) => `Confirm your new email for ${app}`,
    heading: 'Confirm your new email',
    link: 'Press the button to use this address for your account from now on.',
    button: 'Confirm this address',
    code: 'Type this code to use this address for your account from now on.',
  },
  'old-email': {
    subject: (app) => `Your email for ${app} is about to change`,
    heading: 'Is this change yours?',
    link: 'Someone asked to use another email address for your account. Press the button if that was you.',
    button: 'Yes, change it',
    code: 'Someone asked to use another email address for your account. Type this code if that was you.',
  },
  code: {
    subject: (app) => `Your code for ${app}`,
    heading: 'Your code',
    link: 'Type this code to go on.',
    button: '',
    code: 'Type this code to go on.',
  },
  'password-changed': {
    subject: (app) => `Your password for ${app} was changed`,
    heading: 'Your password was changed',
    link: '',
    button: '',
    code: 'If that wasn’t you, choose a new password in the app and answer this email.',
  },
  'email-changed': {
    subject: (app) => `Your email for ${app} was changed`,
    heading: 'Your email was changed',
    link: '',
    button: '',
    code: 'This address no longer signs in to your account. If that wasn’t you, answer this email.',
  },
};

export function visitorAuthEmail({
  kind,
  appName,
  host = null,
  url,
  code,
}: VisitorAuthEmailInput): RenderedEmail & { subject: string } {
  const words = WORDS[kind];
  const name = escapeHtml(appName);
  const notice = !url && !code;
  const site = host ? `${name} (${escapeHtml(host)})` : name;
  const digits = code
    ? `<span style="font-size:28px;font-weight:650;letter-spacing:0.18em;">${escapeHtml(code)}</span>`
    : null;
  return {
    subject: words.subject(appName),
    ...renderEmailLayout({
      previewText: `${words.heading}: ${name}.`,
      heading: words.heading,
      paragraphs: [
        url ? words.link : words.code,
        ...(digits ? [...(url ? ['Or type this code in the app:'] : []), digits] : []),
      ],
      ...(url ? { cta: { label: words.button, url }, showLink: true } : {}),
      ...(notice
        ? {}
        : {
            footerNote:
              'It works once, and only for a short time. Didn’t ask for it? Ignore this email.',
          }),
      brand: { name, ours: false },
      // EB6.13: says who wrote and why, as spam filters and people both look for.
      footer: {
        reason:
          kind === 'invite'
            ? `You get this email because someone at ${site} invited this address.`
            : `You get this email because this address was used on ${site}.`,
      },
    }),
  };
}
