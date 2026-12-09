import { ForbiddenException } from '@nestjs/common';

/** B7.3.2: thrown when a user's daily AI cost cap is reached. `resetAt` (UTC midnight) lets the frontend
 * show "try again at 5pm" instead of a bare error. */
export class AiBudgetExceededException extends ForbiddenException {
  constructor(resetAt: Date) {
    super({
      code: 'AI_BUDGET_EXCEEDED',
      // MULTI-PROJECT M4.4: the cap is per account, so it's shared by all of the owner's sites.
      message:
        "You've reached today's AI limit for your account (all your sites share it). It resets at midnight UTC.",
      details: { resetAt: resetAt.toISOString() },
    });
  }
}
