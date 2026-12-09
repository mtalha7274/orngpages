import { type MailMessage, type MailTransport, senderFor } from './mail-transport';

/** Mailtrap's sending API for one-to-one emails (their official client uses the same host and path). */
const MAILTRAP_SEND_URL = 'https://send.api.mailtrap.io/api/send';
const TIMEOUT_MS = 15_000;

/** "Name <hello@…>" (or a bare address) as Mailtrap's `{ name, email }`. */
function addressOf(from: string): { name?: string; email: string } {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (!match) {
    return { email: from.trim() };
  }
  const name = match[1]!.trim();
  return name ? { name, email: match[2]!.trim() } : { email: match[2]!.trim() };
}

/**
 * RE-ENGAGEMENT-PLAN RE-D5: reminders through Mailtrap's HTTPS API, apart from Resend's daily cap and reputation.
 * HTTPS rather than SMTP: SMTP ports are blocked on many networks.
 */
export class MailtrapTransport implements MailTransport {
  constructor(
    private readonly token: string,
    private readonly from: string,
  ) {}

  async send(message: MailMessage): Promise<void> {
    const response = await fetch(MAILTRAP_SEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: addressOf(senderFor(message.from ?? this.from, message.fromName)),
        to: [{ email: message.to }],
        ...(message.replyTo ? { reply_to: { email: message.replyTo } } : {}),
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.headers ? { headers: message.headers } : {}),
        category: 'engagement',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw new Error(`Mailtrap send failed: ${response.status} ${detail}`);
    }
  }
}
