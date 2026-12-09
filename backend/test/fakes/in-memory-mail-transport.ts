import type { MailMessage, MailTransport } from '../../src/mail/mail-transport';

/** Records sent mail instead of hitting SMTP/Resend (B1.8.3). */
export class InMemoryMailTransport implements MailTransport {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }

  clear(): void {
    this.sent.length = 0;
  }
}
