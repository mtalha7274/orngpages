/** Maps `error.code` to plain-language copy (F7.8.1). Unknown codes fall back to the server's own message. */
export function chatErrorCopy(code: string, fallback: string): string {
  switch (code) {
    case 'RATE_LIMITED':
      return 'One sec, too many requests';
    case 'AI_BUDGET_EXCEEDED':
      return fallback || "We've done a lot today! I'll be ready again soon.";
    case 'PROVIDER_UNAVAILABLE':
    case 'TIMEOUT':
      return "I couldn't reach my brain for a moment";
    default:
      return fallback || 'Something went wrong. Please try again.';
  }
}

export const RECONNECTING_COPY = 'Still working on your last request…';
