import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Cloudflare's documented test secrets (always pass, always fail, already spent). They answer with a placeholder
 * action and hostname, so those aren't checked for them (SECURITY-FIXES-PLAN SF10.2). Never used in production. */
const TEST_SECRET = /^[123]x0+AA$/;

export interface TurnstileExpectations {
  /** The widget's `action`; a token made for another form doesn't count. */
  action?: string;
  /** The page's hostname the token was solved on. */
  hostname?: string;
}

/** B11.1.4, SIGNUP-ABUSE-PLAN S5.1: site contact forms and signup. Verified only when a secret key is configured,
 * unset in dev, so local testing isn't blocked on a real Cloudflare site. */
@Injectable()
export class TurnstileVerifier {
  private readonly logger = new Logger(TurnstileVerifier.name);

  constructor(private readonly config: AppConfigService) {}

  /** Whether verification is on (a secret key is set). */
  get enabled(): boolean {
    return Boolean(this.config.get('spam').TURNSTILE_SECRET_KEY);
  }

  async verify(
    token: string | undefined,
    remoteIp: string | null,
    expect: TurnstileExpectations = {},
  ): Promise<boolean> {
    const { TURNSTILE_SECRET_KEY } = this.config.get('spam');
    if (!TURNSTILE_SECRET_KEY) {
      return true;
    }
    if (!token) {
      return false;
    }
    try {
      const body = new URLSearchParams({ secret: TURNSTILE_SECRET_KEY, response: token });
      if (remoteIp) {
        body.set('remoteip', remoteIp);
      }
      const response = await fetch(VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await response.json()) as {
        success: boolean;
        action?: string;
        hostname?: string;
      };
      if (!data.success) {
        return false;
      }
      if (TEST_SECRET.test(TURNSTILE_SECRET_KEY)) {
        return true;
      }
      if (expect.action && data.action !== expect.action) {
        this.logger.warn(`turnstile.wrong_action got=${data.action ?? ''} want=${expect.action}`);
        return false;
      }
      if (expect.hostname && data.hostname?.toLowerCase() !== expect.hostname.toLowerCase()) {
        this.logger.warn(
          `turnstile.wrong_hostname got=${data.hostname ?? ''} want=${expect.hostname}`,
        );
        return false;
      }
      return true;
    } catch (error) {
      this.logger.warn('turnstile.verify_failed', error instanceof Error ? error.stack : error);
      return false;
    }
  }
}
