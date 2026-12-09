import { type AccountProduct, ASSISTANT_PRODUCT_NAME, PRODUCT_NAME } from '@repo/shared';
import { emailBrandFor, renderEmailLayout, type RenderedEmail } from './base-layout';

/**
 * ORNGBOT-AUTH-PLAN BS2.3: every account email names the account's product (OrngPages and OrngBot accounts are
 * separate) and wears its brand. Links are built by the caller on that product's own address.
 */
function nameOf(product: AccountProduct): string {
  return product === 'bot' ? ASSISTANT_PRODUCT_NAME : PRODUCT_NAME;
}

/** MCP-FIRST-PLAN MF9.2 (section 11): the welcome line while the builder's AI chat is off for the account. */
export const OWN_AI_WELCOME_LINE =
  'Your site is ready to build. Open it and connect Claude, ChatGPT or Gemini: it takes about a minute.';

/**
 * The first email an account gets. `builderChat` false (MCP-FIRST-PLAN MF9.2): an OrngPages account whose AI chat is
 * off is told to connect its own AI instead; with the chat on (the default) it's as before.
 */
export function verifyEmailTemplate(
  product: AccountProduct,
  verifyUrl: string,
  { builderChat = true }: { builderChat?: boolean } = {},
): RenderedEmail {
  const name = nameOf(product);
  return renderEmailLayout({
    brand: emailBrandFor(product),
    previewText: `One click and your ${name} account is ready.`,
    heading: 'Confirm your email',
    paragraphs: [
      product === 'bot'
        ? 'One click and your account is ready. Your chat assistant is a few minutes away.'
        : builderChat
          ? 'One click and your account is ready. Your first site is a sentence away.'
          : OWN_AI_WELCOME_LINE,
      'The link works for 24 hours.',
    ],
    cta: { label: 'Confirm my email', url: verifyUrl },
    showLink: true,
    footerNote: `Didn't sign up for ${name}? Ignore this email and nothing happens.`,
    ownAi: product !== 'bot' && !builderChat,
  });
}

export function resetPasswordTemplate(product: AccountProduct, resetUrl: string): RenderedEmail {
  const name = nameOf(product);
  return renderEmailLayout({
    brand: emailBrandFor(product),
    previewText: `Choose a new ${name} password.`,
    heading: 'Reset your password',
    paragraphs: [
      `Someone asked to reset the password for your ${name} account. Choose a new one with the button below.`,
      'The link works for 1 hour.',
    ],
    cta: { label: 'Choose a new password', url: resetUrl },
    showLink: true,
    footerNote: "Didn't ask for this? Ignore this email. Your password stays the same.",
  });
}

/** SECURITY-FIXES-PLAN SF9.2: someone signed up with an email that already has an account on this product. The
 * sign-up page says "check your email" either way, so it never reveals who has an account. `resetUrl` is null for
 * Google-only accounts. */
export function existingAccountTemplate(
  product: AccountProduct,
  signInUrl: string,
  resetUrl: string | null,
): RenderedEmail {
  const name = nameOf(product);
  return renderEmailLayout({
    brand: emailBrandFor(product),
    previewText: `You already have a ${name} account.`,
    heading: 'You already have an account',
    paragraphs: resetUrl
      ? [
          `Someone just tried to sign up for ${name} with this email, but it already has an account. Sign in to pick up where you left off.`,
          `Forgot your password? Choose a new one here (the link works for 1 hour): <a href="${resetUrl}">${resetUrl}</a>`,
        ]
      : [
          `Someone just tried to sign up for ${name} with this email, but it already has an account that signs in with Google.`,
          'Use "Continue with Google" on the sign-in page.',
        ],
    cta: { label: 'Sign in', url: signInUrl },
    footerNote: "Wasn't you? Ignore this email. Nothing about your account has changed.",
  });
}

export function passwordChangedTemplate(product: AccountProduct): RenderedEmail {
  const name = nameOf(product);
  return renderEmailLayout({
    brand: emailBrandFor(product),
    previewText: `Your ${name} password was changed.`,
    heading: 'Your password was changed',
    paragraphs: [`Your ${name} password was just changed, and every other device was signed out.`],
    footerNote:
      "Wasn't you? Reset your password from the sign-in page right away, then reply to this email so we can help.",
  });
}

/** ANALYTICS-SEO-PLAN AS0.7, AS8.3: Google sign-in was linked to an existing account. */
export function googleLinkedTemplate(product: AccountProduct, googleEmail: string): RenderedEmail {
  const name = nameOf(product);
  return renderEmailLayout({
    brand: emailBrandFor(product),
    previewText: `You can now sign in to ${name} with Google.`,
    heading: 'Google sign-in was added',
    paragraphs: [
      `You just signed in with the Google account ${googleEmail}, so it's now linked to your ${name} account. You can sign in with Google or with your password.`,
      'You can remove Google sign-in from your Account page at any time.',
    ],
    footerNote:
      "Wasn't you? Change your password, remove Google sign-in from Account, and reply to this email so we can help.",
  });
}

/** The last email an account gets: it and everything in it were deleted (by the owner, or our team). */
export function accountDeletedTemplate(product: AccountProduct): RenderedEmail {
  const name = nameOf(product);
  return renderEmailLayout({
    brand: emailBrandFor(product),
    previewText: `Your ${name} account was deleted.`,
    heading: 'Your account was deleted',
    paragraphs: [
      product === 'bot'
        ? 'Your account and everything in it have been deleted: your bots stopped answering and their data was removed.'
        : 'Your account and everything in it have been deleted: your sites were taken offline and their data removed.',
      `Thanks for trying ${name}. If you ever want to come back, you're always welcome.`,
    ],
    footerNote: "Didn't ask for this? Reply to this email right away.",
  });
}
