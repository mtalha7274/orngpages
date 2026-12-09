/**
 * AI-KEYS-PLAN AK4.3: why a call was refused, said once and shown by both doors: the site's (`{ error: { code,
 * message } }`, read by the kit) and the OpenAI-compatible one (`{ error: { message, type, code } }`).
 */
export type AppAiErrorCode =
  | 'ai_disabled'
  | 'ai_off'
  | 'invalid_key'
  | 'browser_origin'
  | 'key_paused'
  | 'key_cap_reached'
  | 'insufficient_credits'
  | 'daily_limit'
  | 'rate_limited'
  | 'visitor_daily_limit'
  | 'task_not_found'
  | 'sign_in_required'
  | 'not_allowed'
  | 'invalid_request'
  | 'unsupported'
  | 'bad_output'
  | 'busy';

/** A call that hangs stops here, under Cloudflare's 100 s idle limit on platform hosts. */
export const CALL_TIMEOUT_MS = 85_000;

export class AppAiError extends Error {
  constructor(
    readonly status: number,
    readonly code: AppAiErrorCode,
    message: string,
    /** Seconds, for 429s. */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'AppAiError';
  }
}

export const aiErrors = {
  disabled: () => new AppAiError(404, 'ai_disabled', 'AI is not available on this server.'),
  off: () =>
    new AppAiError(403, 'ai_off', 'AI is off for this project. Turn it on in the project panel.'),
  paused: () => new AppAiError(403, 'key_paused', 'AI is paused for this project right now.'),
  capReached: () =>
    new AppAiError(
      402,
      'key_cap_reached',
      'This key reached its monthly limit. The owner can raise it in the AI tab.',
    ),
  credits: () =>
    new AppAiError(
      402,
      'insufficient_credits',
      'AI is unavailable right now: the account is out of credits.',
    ),
  daily: () =>
    new AppAiError(
      429,
      'daily_limit',
      "AI reached today's limit for this account. Try tomorrow.",
      3600,
    ),
  busy: () => new AppAiError(502, 'busy', 'AI is busy right now. Try again in a minute.'),
};
