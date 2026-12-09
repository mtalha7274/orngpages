import { PRODUCT_NAME } from '@repo/shared';
import { APP_EMAIL_OVERAGE_CREDITS } from '@repo/shared/plans';
import { renderEmailLayout, type RenderedEmail } from './base-layout';

/** Project names are the owner's own text. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export type AllowanceNoticeKind = 'records' | 'accounts' | 'storage' | 'emails';

const LABEL: Record<AllowanceNoticeKind, string> = {
  records: 'database records',
  accounts: 'users',
  storage: 'file storage',
  emails: 'app emails this month',
};

/** What happens at the limit, said once in every warning. */
const AT_THE_LIMIT: Record<AllowanceNoticeKind, string> = {
  records:
    "At the limit you can't add more records yourself. What your app's users add keeps saving.",
  accounts: 'New people can keep signing up past it.',
  storage:
    'At the limit new uploads stop, in every project on your account. Delete files you no longer need, or upgrade for more room.',
  emails: `Past it, each email uses ${APP_EMAIL_OVERAGE_CREDITS} credits from your balance. Sign-in and order emails never stop.`,
};

/**
 * OFFER-PLAN OF3.4: an allowance is at 80% or full. `projectName` is null for what the whole account shares (file
 * storage, emails).
 */
export function allowanceWarningTemplate(input: {
  kind: AllowanceNoticeKind;
  level: 80 | 100;
  used: string;
  limit: string;
  projectName: string | null;
  url: string;
}): RenderedEmail & { subject: string } {
  const label = LABEL[input.kind];
  const headline = (name: string | null) =>
    name === null
      ? `Your apps ${input.level === 100 ? 'reached their' : 'are at 80% of their'} ${label}`
      : `${name}'s app ${input.level === 100 ? 'reached its' : 'is at 80% of its'} ${label}`;
  return {
    subject: headline(input.projectName),
    ...renderEmailLayout({
      previewText: `${input.used} of ${input.limit} ${label}.`,
      heading: headline(input.projectName === null ? null : escapeHtml(input.projectName)),
      paragraphs: [
        `${input.used} of the ${input.limit} ${label} your plan includes${input.projectName ? ' for this project' : ''}.`,
        AT_THE_LIMIT[input.kind],
      ],
      cta: { label: input.kind === 'emails' ? 'See your credits' : 'Open Cloud', url: input.url },
    }),
  };
}

/** OFFER-PLAN OF3.3: the owner's credits ran out while their apps were past the included emails. */
export function emailGraceTemplate(input: {
  grace: number;
  billingUrl: string;
}): RenderedEmail & { subject: string } {
  return {
    subject: 'Your apps are sending emails on us for now',
    ...renderEmailLayout({
      previewText: 'Sign-in and order emails keep going.',
      heading: 'Your apps are sending emails on us for now',
      paragraphs: [
        `Your apps have sent more emails than your plan includes this month, and your credits have run out. The next ${input.grace.toLocaleString('en-US')} are on us.`,
        `Sign-in and order emails keep going either way. After those, each one uses ${APP_EMAIL_OVERAGE_CREDITS} credits, taken from your next credits.`,
      ],
      cta: { label: 'Get credits', url: input.billingUrl },
    }),
  };
}

/** OFFER-PLAN OF5.7: past the grace, emails are now email debt. */
export function emailDebtTemplate(input: { billingUrl: string }): RenderedEmail & {
  subject: string;
} {
  return {
    subject: 'Your apps’ emails are now taken from your next credits',
    ...renderEmailLayout({
      previewText: 'Sign-in and order emails still go out.',
      heading: 'Your apps’ emails are now taken from your next credits',
      paragraphs: [
        `This month's extra emails on us are used up. Sign-in and order emails still go out: each now uses ${APP_EMAIL_OVERAGE_CREDITS} credits, taken from your next monthly credits or credit pack before anything else.`,
        'AI changes start again once that is covered. You can always edit text and photos yourself for free.',
      ],
      cta: { label: 'Get credits', url: input.billingUrl },
    }),
  };
}

/** OFFER-PLAN OF6.4: to our team, never the owner. */
export function ceilingAlertTemplate(input: {
  projectName: string;
  projectId: string;
  ownerEmail: string;
  kind: 'records' | 'accounts' | 'orders';
  count: number;
  ceiling: number;
  adminUrl: string;
}): RenderedEmail & { subject: string } {
  const what =
    input.kind === 'records'
      ? 'records'
      : input.kind === 'accounts'
        ? 'users'
        : 'orders this month';
  return {
    subject: `[${PRODUCT_NAME}] A live app reached its ${input.kind === 'orders' ? 'orders' : what} ceiling`,
    ...renderEmailLayout({
      previewText: `${input.projectName}: ${input.count} ${what}.`,
      heading: `A live app reached its ${input.kind === 'orders' ? 'orders' : what} ceiling`,
      paragraphs: [
        input.kind === 'orders'
          ? `The account that owns <strong>${escapeHtml(input.projectName)}</strong> (${input.projectId}), ${escapeHtml(input.ownerEmail)}, has ${input.count.toLocaleString('en-US')} live orders this month across its projects; its plan's ceiling is ${input.ceiling.toLocaleString('en-US')} (STORE-RETURN-PLAN SR0.3).`
          : `<strong>${escapeHtml(input.projectName)}</strong> (${input.projectId}), owned by ${escapeHtml(input.ownerEmail)}, has ${input.count.toLocaleString('en-US')} live ${what}; its safety ceiling is ${input.ceiling.toLocaleString('en-US')}.`,
        input.kind === 'records'
          ? "Its users' new records are refused until it's under again. Edits and deletes still work."
          : input.kind === 'accounts'
            ? "New sign-ups are refused until it's under again. Existing users still sign in."
            : 'Its checkouts take orders as requests into Leads until the month ends; the owner sees it in Cloud, Store.',
        input.kind === 'orders'
          ? 'Check it for abuse, or raise the account to Custom.'
          : 'The owner has not been told. Check it for abuse, or raise the account to Custom.',
      ],
      cta: { label: 'Open in admin', url: input.adminUrl },
    }),
  };
}

/** OFFER-PLAN OF3.8: an account's email debt passed a month of its plan's credits. */
export function emailDebtAlertTemplate(input: {
  ownerEmail: string;
  debtCredits: string;
  monthlyCredits: number;
  adminUrl: string;
}): RenderedEmail & { subject: string } {
  return {
    subject: `[${PRODUCT_NAME}] Email debt above a month of credits`,
    ...renderEmailLayout({
      previewText: `${input.ownerEmail} owes ${input.debtCredits} for app emails.`,
      heading: 'Email debt above a month of credits',
      paragraphs: [
        `${escapeHtml(input.ownerEmail)} owes ${input.debtCredits} for app emails sent with no credits left, more than their plan's ${input.monthlyCredits} monthly credits.`,
        'Sign-in and order emails keep sending. Check it for abuse.',
      ],
      cta: { label: 'Open in admin', url: input.adminUrl },
    }),
  };
}
