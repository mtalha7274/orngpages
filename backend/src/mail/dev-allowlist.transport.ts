import { Logger } from '@nestjs/common';
import type { MailMessage, MailTransport } from './mail-transport';

const logger = new Logger('mail');

/** `DEV_EMAIL_ALLOWLIST`: addresses (`me@gmail.com`) and whole domains (`@example.com`), comma-separated. */
export function parseAllowlist(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export function allowed(to: string, allowlist: string[]): boolean {
  const address = to.trim().toLowerCase();
  return allowlist.some((entry) =>
    entry.startsWith('@') ? address.endsWith(entry) : address === entry,
  );
}

/**
 * Development sends through the same providers as production, but only to the addresses in `DEV_EMAIL_ALLOWLIST`:
 * the dev database is full of test accounts with made-up addresses, and mail to them would bounce and hurt the
 * sending domains. Anything else is skipped (and logged) as if it were sent, so the flow that sent it carries on.
 */
export class DevAllowlistTransport implements MailTransport {
  constructor(
    private readonly inner: MailTransport,
    private readonly allowlist: string[],
  ) {}

  async send(message: MailMessage): Promise<void> {
    if (!allowed(message.to, this.allowlist)) {
      logger.log(
        `mail.dev_skipped to=${message.to} subject="${message.subject}" (not in DEV_EMAIL_ALLOWLIST)`,
      );
      return;
    }
    await this.inner.send(message);
  }
}

/** Wraps `transport` in the allowlist everywhere but production. */
export function guardForDev(
  transport: MailTransport,
  nodeEnv: string,
  allowlist: string | undefined,
): MailTransport {
  return nodeEnv === 'production'
    ? transport
    : new DevAllowlistTransport(transport, parseAllowlist(allowlist));
}
