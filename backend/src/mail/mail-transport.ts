import { type AccountProduct, ASSISTANT_PRODUCT_NAME } from '@repo/shared';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /** EXPERIENCE-PLAN U7.1: send as this name (the owner's business) from our usual address. */
  fromName?: string;
  /** DYNAMIC-SITES-PLAN DY3.7: another sending address (`APP_EMAIL_FROM`) instead of `EMAIL_FROM`. */
  from?: string;
  /** Extra headers, e.g. RE-ENGAGEMENT-PLAN's `List-Unsubscribe` and `List-Unsubscribe-Post`. */
  headers?: Record<string, string>;
  /** OPEN-SOURCE-PLAN OS2.2.3: already handed to the worker once (`send-mail`): send here or skip, never again. */
  handedOff?: boolean;
  /** ORNGBOT-REBRAND-PLAN BR1.3: the recipient's product. `bot` sends from the bot's own address and name
   * (`withProductSender`). */
  product?: AccountProduct;
}

/** The notifications job that carries a message to the worker, where a self-hosted owner's keys are. */
export const SEND_MAIL_JOB = 'send-mail';

/** OS2.2.3: whether this process can send email (a key and a sender, from the env or the Keys page). */
export function mailReady(mail: { RESEND_API_KEY?: string; EMAIL_FROM?: string }): boolean {
  return Boolean(mail.RESEND_API_KEY && mail.EMAIL_FROM);
}

/** `EMAIL_FROM` ("Name <hello@…>" or a bare address) with the display name swapped for `fromName`. */
export function senderFor(emailFrom: string, fromName?: string): string {
  if (!fromName) {
    return emailFrom;
  }
  const address = /<([^>]+)>/.exec(emailFrom)?.[1] ?? emailFrom.trim();
  return `"${fromName.replaceAll(/["\\\r\n<>]/g, '').slice(0, 70)}" <${address}>`;
}

/** The mail settings `withProductSender` reads. */
export interface ProductSenderSettings {
  ASSISTANT_EMAIL_FROM?: string;
  ASSISTANT_EMAIL_REPLY_TO?: string;
  MAIL_FROM_NAME_BOT?: string;
  SUPPORT_EMAIL?: string;
}

/**
 * ORNGBOT-REBRAND-PLAN BR1.3: a bot account's email comes from the bot product's own address (`ASSISTANT_EMAIL_FROM`,
 * its own sending domain) and name, with its own Reply-To. Without that address: `EMAIL_FROM`'s address under the bot
 * product's name, as before. What the caller set itself wins.
 */
export function withProductSender(message: MailMessage, mail: ProductSenderSettings): MailMessage {
  if (message.product !== 'bot') {
    // EMAIL_FROM's domain usually only sends, so an answer to it would bounce: it goes to SUPPORT_EMAIL. An app's
    // email (its own `from`) is the business's, and never points at us.
    const support = message.from || message.replyTo ? undefined : mail.SUPPORT_EMAIL;
    return support ? { ...message, replyTo: support } : message;
  }
  const from = message.from ?? mail.ASSISTANT_EMAIL_FROM;
  const fromName =
    message.fromName ??
    mail.MAIL_FROM_NAME_BOT ??
    (mail.ASSISTANT_EMAIL_FROM ? undefined : ASSISTANT_PRODUCT_NAME);
  const replyTo = message.replyTo ?? mail.ASSISTANT_EMAIL_REPLY_TO;
  return {
    ...message,
    ...(from ? { from } : {}),
    ...(fromName ? { fromName } : {}),
    ...(replyTo ? { replyTo } : {}),
  };
}

export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/** OPEN-SOURCE-PLAN OS2.2.1: what a flow someone waits on (a password reset) says when email isn't set up. */
export const EMAIL_NOT_SET_UP_MESSAGE =
  "Email isn't set up on this install yet, so no email can be sent. Add a Resend key on the Keys page.";
