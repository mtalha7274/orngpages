export type ApiErrorCode =
  'NETWORK_ERROR' | 'TIMEOUT' | 'ABORTED' | 'INVALID_RESPONSE' | (string & {});

interface ApiErrorInit {
  /** HTTP status, or 0 when the request never got a response. */
  status: number;
  code: ApiErrorCode;
  message: string;
  details?: unknown;
  /** From the `Retry-After` header on 429/503 responses. */
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: unknown;
  readonly retryAfterSeconds: number | undefined;

  constructor({ status, code, message, details, retryAfterSeconds }: ApiErrorInit) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  /** Network failures, timeouts and 5xx responses are worth retrying; 4xx and cancellations are not. */
  get isRetryable(): boolean {
    if (this.status === 0) {
      return this.code !== 'ABORTED';
    }
    return this.status >= 500;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Parses a `Retry-After` header given in seconds or as an HTTP date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, Math.ceil(seconds));
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000));
}

export function fallbackErrorMessage(status: number): string {
  if (status === 404) {
    return "We couldn't find what you were looking for.";
  }
  if (status === 429) {
    return 'Too many requests. Please wait a moment and try again.';
  }
  if (status >= 500) {
    return 'Something went wrong on our side. Please try again.';
  }
  return 'Something went wrong. Please try again.';
}
