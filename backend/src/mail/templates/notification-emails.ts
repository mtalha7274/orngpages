import { PRODUCT_NAME } from '@repo/shared';
import { CREDITS_EXPLAINER } from '@repo/shared/plans';
import { BACKEND_ALERT_TITLES, type BackendAlert, backendAlertText } from '@repo/shared/backend';
import { type EmailBrand, renderEmailLayout, type RenderedEmail } from './base-layout';

/** Every field here can be visitor-supplied (a lead's own name/message) — `renderEmailLayout`'s paragraphs
 * are otherwise trusted, app-authored copy, so anything interpolated from a submission is escaped first. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export interface FormMessageEmailInput {
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  /** CLONE-IMPORT-PLAN LF3.4: every answer the form had, in its order (the email and phone are listed first). */
  fields?: { name: string; label: string; value: string | string[] }[];
  formSource: string;
  /** Which of the owner's sites it came through (MULTI-PROJECT M4.3). */
  siteName?: string | null;
  /** ORNGBOT-APP-PLAN BA8: a lead from OrngBot links to its conversation in the OrngBot app. */
  viewUrl?: { label: string; url: string } | null;
  /** ORNGBOT-AUTH-PLAN BS3.5: the brand of the account it goes to (an OrngBot account's leads wear OrngBot's). */
  brand?: EmailBrand;
}

/** B11.5.1: a message from a site's contact form: name, tap-to-call phone, email, the message and its form, and a
 * button that answers the visitor (email, else a call). `replyTo` (set by the caller to the visitor's own email)
 * makes the mail client's own Reply go straight back to them too. The email is the owner's copy of the message:
 * there's no list of them in the app. */
export function formMessageTemplate(input: FormMessageEmailInput): RenderedEmail {
  const details: string[] = [];
  if (input.phone) {
    details.push(`Phone: <a href="tel:${escapeHtml(input.phone)}">${escapeHtml(input.phone)}</a>`);
  }
  if (input.email) {
    details.push(
      `Email: <a href="mailto:${escapeHtml(input.email)}">${escapeHtml(input.email)}</a>`,
    );
  }
  // LF3.4: the rest of the form's answers, labels and values escaped (both are the visitor's or the site's).
  const shown = new Set(['name', 'email', 'phone', 'message']);
  for (const field of input.fields ?? []) {
    if (shown.has(field.name)) {
      continue;
    }
    const value = Array.isArray(field.value) ? field.value.join(', ') : field.value;
    details.push(`${escapeHtml(field.label)}: ${escapeHtml(value).replaceAll('\n', '<br />')}`);
  }
  details.push(`Source: ${escapeHtml(input.formSource)}`);

  return renderEmailLayout({
    brand: input.brand,
    previewText: `${escapeHtml(input.name)} wrote through ${input.siteName ? escapeHtml(input.siteName) : 'your project'}.`,
    heading: `New message from ${escapeHtml(input.name)}`,
    paragraphs: [
      details.join('<br />'),
      ...(input.message
        ? [`<em>"${escapeHtml(input.message)}"</em>`]
        : ['No message. They left contact details only.']),
    ],
    // The layout puts these into the HTML as they are, and the name and email are the visitor's own.
    cta: input.email
      ? { label: `Reply to ${escapeHtml(input.name)}`, url: `mailto:${escapeHtml(input.email)}` }
      : input.phone
        ? { label: `Call ${escapeHtml(input.name)}`, url: `tel:${escapeHtml(input.phone)}` }
        : undefined,
    footerNote:
      [
        input.email ? `Just reply to this email to reach ${escapeHtml(input.name)} directly.` : '',
        input.viewUrl
          ? `<a href="${escapeHtml(input.viewUrl.url)}" style="color:inherit;">${escapeHtml(input.viewUrl.label)}</a>`
          : '',
      ]
        .filter(Boolean)
        .join(' ') || undefined,
  });
}

export function domainConnectedTemplate(hostname: string): RenderedEmail {
  return renderEmailLayout({
    previewText: `${hostname} is live.`,
    heading: 'Your domain is connected',
    paragraphs: [
      `Visitors can now reach your site at <a href="https://${escapeHtml(hostname)}" style="color:#151412;font-weight:600;">${escapeHtml(hostname)}</a>. Secure HTTPS is on, and your old address forwards here.`,
    ],
  });
}

export function domainBrokenTemplate(hostname: string): RenderedEmail {
  return renderEmailLayout({
    previewText: `We can no longer verify ${hostname}.`,
    heading: 'Your domain needs attention',
    paragraphs: [
      `The DNS records for <strong>${escapeHtml(hostname)}</strong> no longer point at your site, so visitors may not reach it there.`,
      "This usually happens after a change at your domain provider. Your site's Domain settings show exactly which record to fix.",
    ],
  });
}

/** EXTERNAL-BACKEND-PLAN EB6.2: a live app's own Supabase is paused, gone, or open to strangers. */
export function backendAlertTemplate(
  alert: BackendAlert,
  siteName: string,
  pageUrl: string,
): RenderedEmail {
  const site = `<strong>${escapeHtml(siteName)}</strong>`;
  if (alert.problem === 'open') {
    return renderEmailLayout({
      previewText: `Someone could read data on ${escapeHtml(siteName)} that isn't meant for them.`,
      heading: BACKEND_ALERT_TITLES.open,
      paragraphs: [
        `We tried the database behind ${site} as a stranger, the way we do before you publish. This is open now:`,
        alert.lines.map((line) => `• ${escapeHtml(line)}`).join('<br />'),
        'Something changed since your last publish, here or on Supabase. Ask your AI to fix the access rules, or change them on Supabase.',
      ],
      cta: { label: 'Open the Supabase page', url: pageUrl },
    });
  }
  return renderEmailLayout({
    previewText: escapeHtml(backendAlertText(alert)),
    heading: BACKEND_ALERT_TITLES[alert.problem],
    paragraphs: [
      `This is about ${site}. ${escapeHtml(backendAlertText(alert))}`,
      alert.problem === 'paused'
        ? 'Your data is safe. Supabase pauses projects on its free plan; its paid plan never does.'
        : 'If you deleted it yourself, you can choose another one under Integrations.',
    ],
    cta: { label: 'Open the Supabase page', url: pageUrl },
  });
}

export function publishFailedTemplate(): RenderedEmail {
  return renderEmailLayout({
    previewText: "Your latest changes didn't publish. Your live site is fine.",
    heading: "Your changes didn't publish",
    paragraphs: [
      "We couldn't publish your latest changes. Your live site wasn't touched and is still online.",
      'Open the builder and press Publish again. If it keeps failing, reply to this email and we will look into it.',
    ],
  });
}

/** CODE-EXPORT-PLAN CE4.6: a downloaded copy of the site sends form messages we can't take (one a day per reason). */
export function formRefusedTemplate(text: string, settingsUrl: string): RenderedEmail {
  return renderEmailLayout({
    previewText: text,
    heading: 'Your form is being turned away',
    paragraphs: [
      escapeHtml(text),
      'Visitors who fill it in see an error, and their messages are not saved until this is fixed.',
    ],
    cta: { label: 'Open settings', url: settingsUrl },
  });
}

/** Z14.8: every billing email's subject names us, and its sender is us. */
export function billingSubject(subject: string): string {
  return `${PRODUCT_NAME}: ${subject}`;
}

export const BILLING_SENDER_NAME = PRODUCT_NAME;

/** Z14.8: under every billing email: the statement name and where to ask. */
export function billingFooter(supportEmail: string): string {
  const email = escapeHtml(supportEmail);
  return `Payments for ${PRODUCT_NAME} may appear on your card statement as Paddle.net, our payment provider. Questions about a charge? Write to <a href="mailto:${email}">${email}</a>.`;
}

/** `SUPPORT_EMAIL`, or EMAIL_FROM's address; none on a self-hosted install without email (OS2.2.1). */
export function supportEmailOf(mail: { SUPPORT_EMAIL?: string; EMAIL_FROM: string }): string;
export function supportEmailOf(mail: {
  SUPPORT_EMAIL?: string;
  EMAIL_FROM?: string;
}): string | undefined;
export function supportEmailOf(mail: {
  SUPPORT_EMAIL?: string;
  EMAIL_FROM?: string;
}): string | undefined {
  if (mail.SUPPORT_EMAIL) return mail.SUPPORT_EMAIL;
  if (!mail.EMAIL_FROM) return undefined;
  return /<([^>]+)>/.exec(mail.EMAIL_FROM)?.[1] ?? mail.EMAIL_FROM.trim();
}

export function paymentFailedTemplate(billingUrl: string, supportEmail: string): RenderedEmail {
  return renderEmailLayout({
    previewText: 'We couldn’t process your payment.',
    heading: 'Payment failed',
    paragraphs: [
      "We couldn't charge your card. Update your payment method to keep your project live.",
    ],
    cta: { label: 'Update payment method', url: billingUrl },
    footerNote: billingFooter(supportEmail),
  });
}

/** B13.4.3: sent the moment a lapsed/canceled subscription takes a published site offline. */
export function subscriptionLapsedTemplate(
  billingUrl: string,
  supportEmail: string,
): RenderedEmail {
  return renderEmailLayout({
    previewText: 'Your newest live project stays online on Free.',
    heading: 'Your plan has ended',
    paragraphs: [
      'Your subscription ended, so your account is on Free now. Your most recently published project stays online at its free address; a custom domain needs a plan.',
      "Any other live projects are offline for visitors. Choose a plan any time and they'll come right back exactly as they were.",
    ],
    cta: { label: 'Choose a plan', url: billingUrl },
    footerNote: billingFooter(supportEmail),
  });
}

/** B13.4.5: sent 3 days before `currentPeriodEnd` when the subscription is set to cancel. */
export function subscriptionEndingSoonTemplate(
  billingUrl: string,
  supportEmail: string,
): RenderedEmail {
  return renderEmailLayout({
    previewText: 'Your subscription is set to cancel soon.',
    heading: 'Your plan ends soon',
    paragraphs: [
      'Your subscription is set to cancel at the end of the current billing period. After that your account is on Free: one project stays online without its custom domain, and the others go offline. Keep it active and nothing changes.',
    ],
    cta: { label: 'Manage billing', url: billingUrl },
    footerNote: billingFooter(supportEmail),
  });
}

/** Z14.8: the owner cancelled (in the app or Paddle's portal). The plan runs to the period's end. */
export function subscriptionCancelledTemplate(input: {
  planName: string;
  endsOn: string;
  billingUrl: string;
  supportEmail: string;
}): RenderedEmail {
  return renderEmailLayout({
    previewText: `Your ${input.planName} plan ends on ${input.endsOn}.`,
    heading: 'Your subscription is cancelled',
    paragraphs: [
      `Your ${input.planName} plan won't renew. Everything keeps working until <strong>${input.endsOn}</strong>. Then your account moves to Free: your newest live project stays online without its custom domain, and the others go offline. You won't be charged again.`,
      'Changed your mind? Resume it from your billing page any time before then.',
    ],
    cta: { label: 'Resume my plan', url: input.billingUrl },
    footerNote: billingFooter(input.supportEmail),
  });
}

/** Z14.8: a credit pack was paid for. */
export function packCreditsAddedTemplate(input: {
  credits: number;
  priceLabel: string;
  billingUrl: string;
  supportEmail: string;
}): RenderedEmail {
  return renderEmailLayout({
    previewText: `${input.credits} AI credits were added to your account.`,
    heading: `${input.credits} AI credits added`,
    paragraphs: [
      `Thanks for your payment of ${input.priceLabel}. <strong>${input.credits} AI credits</strong> are now on your account. Bought credits never expire. ${CREDITS_EXPLAINER}`,
    ],
    cta: { label: `Open ${PRODUCT_NAME}`, url: input.billingUrl },
    footerNote: billingFooter(input.supportEmail),
  });
}

/** Z14.7: a payment was refunded (by us, by Paddle, or after a chargeback). */
export function refundProcessedTemplate(input: {
  /** "your $10 credit pack", "your Pro plan payment". */
  what: string;
  /** "$10.00", or "$5.00 of $10.00". */
  amount: string;
  /** "110 credits", "0 credits". */
  creditsRemoved: string;
  /** "Your Pro plan has ended. Your newest live project stays online on Free…", or null when no plan was involved. */
  planStatus: string | null;
  /** "12.5 credits", or null without a debt. */
  owed: string | null;
  billingUrl: string;
  supportEmail: string;
}): RenderedEmail {
  const paragraphs = [
    `We refunded ${input.amount} for ${input.what}. Refunds can take up to 10 days to show on your statement.`,
    `Because of the refund, ${input.creditsRemoved} were removed from your account.`,
  ];
  if (input.planStatus) {
    paragraphs.push(input.planStatus);
  }
  if (input.owed) {
    paragraphs.push(
      `Some of these credits were already used, so your account has an outstanding balance of <strong>${input.owed}</strong>. New credits will cover it first. Until then, AI changes are paused; you can still edit your project yourself.`,
    );
  }
  return renderEmailLayout({
    previewText: `Your refund of ${input.amount} is processed.`,
    heading: 'Your refund is processed',
    paragraphs,
    cta: { label: 'See billing', url: input.billingUrl },
    footerNote: billingFooter(input.supportEmail),
  });
}

export interface CreditsRefreshedEmailInput {
  credits: number;
  firstMonth: boolean;
  /** Z14.8: these credits came with a payment (the first one or a renewal), not a yearly plan's later month. */
  paid: boolean;
  supportEmail: string;
  /** What happened last month, when there is a last month. */
  lastMonth: { quickEdits: number; sections: number; redesigns: number } | null;
  billingUrl: string;
}

/** PRICING-PLAN P5.2: "Your AI credits for this month are here", with a short look back at last month. */
export function creditsRefreshedTemplate(input: CreditsRefreshedEmailInput): RenderedEmail {
  const paragraphs = [
    ...(input.paid ? ['Thanks, we received your payment.'] : []),
    input.firstMonth
      ? `Welcome aboard. You have <strong>${input.credits} AI credits</strong> for your first month. Ask for any change in the chat. ${CREDITS_EXPLAINER}`
      : `Your <strong>${input.credits} AI credits</strong> for this month are here. Ask for any change in the chat. ${CREDITS_EXPLAINER}`,
  ];
  if (input.lastMonth) {
    const { quickEdits, sections, redesigns } = input.lastMonth;
    const done = [
      quickEdits > 0 ? `${quickEdits} quick edit${quickEdits === 1 ? '' : 's'}` : null,
      sections > 0
        ? `${sections} new section${sections === 1 ? '' : 's'} or page${sections === 1 ? '' : 's'}`
        : null,
      redesigns > 0 ? `${redesigns} redesign${redesigns === 1 ? '' : 's'}` : null,
    ].filter(Boolean);
    paragraphs.push(`Last month: ${done.length > 0 ? done.join(', ') : 'no changes by the AI'}.`);
  }
  paragraphs.push(
    'Undo, publishing and editing by hand are always free. Bought credits never expire.',
  );
  return renderEmailLayout({
    previewText: `Your ${input.credits} AI credits for this month are here.`,
    heading: `${input.credits} AI credits, ready when you are`,
    paragraphs,
    cta: { label: `Open ${PRODUCT_NAME}`, url: input.billingUrl },
    footerNote: billingFooter(input.supportEmail),
  });
}
