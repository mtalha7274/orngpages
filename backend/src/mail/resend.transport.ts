import { Resend } from 'resend';
import { type MailMessage, type MailTransport, senderFor } from './mail-transport';

/** The part of Resend's client the transport uses (a stand-in in tests). */
export interface ResendEmails {
  send: Resend['emails']['send'];
}

/**
 * Waits before each retry of a send that never reached Resend: a lookup of api.resend.com that failed for a moment
 * (a home router's DNS, 2026-11-08) is over in about four seconds. Safe to repeat: nothing was delivered.
 */
const RETRY_DELAYS_MS = [400, 1_200, 2_500];

export class ResendTransport implements MailTransport {
  private readonly emails: ResendEmails;

  constructor(
    apiKey: string,
    private readonly from: string,
    options: { emails?: ResendEmails; sleep?: (ms: number) => Promise<void> } = {},
  ) {
    this.emails = options.emails ?? new Resend(apiKey).emails;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private readonly sleep: (ms: number) => Promise<void>;

  async send(message: MailMessage): Promise<void> {
    const payload = {
      from: senderFor(message.from ?? this.from, message.fromName),
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      replyTo: message.replyTo,
      headers: message.headers,
    };
    for (let attempt = 0; ; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop -- one send at a time, retried only when it never arrived
      const result = await this.emails.send(payload);
      if (!result.error) return;
      // Resend answered (a 4xx or 5xx): the message reached it, so a retry could send it twice. No status means the
      // request never got there (a failed lookup or connection), so trying again is safe.
      const neverArrived = result.error.statusCode == null;
      const delay = RETRY_DELAYS_MS[attempt];
      if (!neverArrived || delay === undefined) {
        throw new Error(`Resend send failed: ${result.error.message}`);
      }
      // eslint-disable-next-line no-await-in-loop
      await this.sleep(delay);
    }
  }
}
