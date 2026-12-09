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

export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/** OPEN-SOURCE-PLAN OS2.2.1: what a flow someone waits on (a password reset) says when email isn't set up. */
export const EMAIL_NOT_SET_UP_MESSAGE =
  "Email isn't set up on this install yet, so no email can be sent. Add a Resend key on the Keys page.";
