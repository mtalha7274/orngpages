import { Logger } from '@nestjs/common';
import type { MailMessage, MailTransport } from './mail-transport';

const logger = new Logger('mail');

/**
 * A failed send (provider outage) shouldn't fail the request that triggered it — signing up or
 * resetting a password must not depend on the mail provider being reachable. Callers that need delivery
 * guarantees should use the `notifications` queue (B11) instead once it exists.
 */
export async function sendMailSafely(mail: MailTransport, message: MailMessage): Promise<void> {
  try {
    await mail.send(message);
  } catch (error) {
    logger.warn(
      `Failed to send "${message.subject}" to ${message.to}`,
      error instanceof Error ? error.stack : error,
    );
  }
}
