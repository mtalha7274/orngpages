import { ApiErrorEnvelopeSchema, AuthSessionSchema } from '@repo/shared';
import type { ZodType } from 'zod';
import { useAuthStore } from '@/features/auth/auth-store';
import { env } from '@/lib/env';
import { reportNetworkFailure, reportNetworkSuccess } from '@/lib/network-status';
import { ApiError, fallbackErrorMessage, isApiError, parseRetryAfter } from './errors';

const DEFAULT_TIMEOUT_MS = 20_000;

export interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Response schema. Always parsed in dev/test; in production only when `alwaysValidate` is set. */
  schema?: ZodType<T>;
  /** Validate in production too: use for critical payloads such as the page and chat. */
  alwaysValidate?: boolean;
  signal?: AbortSignal;
  /** Milliseconds before the request is aborted; `null` disables the timeout. */
  timeoutMs?: number | null;
  idempotencyKey?: string;
  headers?: Record<string, string>;
  /** Attach the access token and refresh once on 401. Defaults to true. */
  authenticated?: boolean;
}

let onSessionExpired: () => void = () => undefined;

/** Called when a refresh fails with 401/403; the app redirects to /login?next=… */
export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

export async function apiRequest<T = void>(
  path: string,
  options: RequestOptions<T> = {},
): Promise<T> {
  const response = await send(path, options);

  if (response.status === 401 && options.authenticated !== false) {
    if (!(await refreshAccessToken())) {
      onSessionExpired();
      throw await toApiError(response);
    }
    return parseResponse(await send(path, options), options);
  }

  return parseResponse(response, options);
}

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Exchanges the httpOnly refresh cookie for a new access token. Concurrent callers share one request.
 * Resolves false when there is no valid session (any 4xx); network and server errors are rethrown so a flaky
 * connection doesn't log the owner out.
 */
export function refreshAccessToken(): Promise<boolean> {
  refreshInFlight ??= performRefresh().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function performRefresh(): Promise<boolean> {
  try {
    const session = await apiRequest('/auth/refresh', {
      method: 'POST',
      schema: AuthSessionSchema,
      alwaysValidate: true,
      authenticated: false,
    });
    useAuthStore.getState().setSession(session);
    return true;
  } catch (error) {
    if (isApiError(error) && error.status >= 400 && error.status < 500) {
      useAuthStore.getState().clearSession();
      return false;
    }
    throw error;
  }
}

function buildUrl(path: string): string {
  return new URL(`${env.VITE_API_BASE_URL}${path}`, window.location.origin).toString();
}

async function send<T>(path: string, options: RequestOptions<T>): Promise<Response> {
  const { method = 'GET', body, signal, timeoutMs = DEFAULT_TIMEOUT_MS, idempotencyKey } = options;

  const headers = new Headers({ Accept: 'application/json', ...options.headers });
  // A file upload (FormData) sets its own multipart boundary; raw bytes (a part of a project file) go as they are.
  const form = body instanceof FormData;
  const bytes = body instanceof Blob || body instanceof ArrayBuffer;
  if (bytes) {
    headers.set('Content-Type', 'application/octet-stream');
  } else if (body !== undefined && !form) {
    headers.set('Content-Type', 'application/json');
  }
  if (idempotencyKey) {
    headers.set('Idempotency-Key', idempotencyKey);
  }
  const accessToken = useAuthStore.getState().accessToken;
  if (options.authenticated !== false && accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs === null
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    const response = await fetch(buildUrl(path), {
      method,
      headers,
      body:
        body === undefined ? undefined : form || bytes ? (body as BodyInit) : JSON.stringify(body),
      credentials: 'include',
      signal: controller.signal,
    });
    reportNetworkSuccess();
    return response;
  } catch (error) {
    if (timedOut) {
      throw new ApiError({
        status: 0,
        code: 'TIMEOUT',
        message: 'This is taking longer than usual. Please try again.',
      });
    }
    if (signal?.aborted) {
      throw new ApiError({ status: 0, code: 'ABORTED', message: 'The request was cancelled.' });
    }
    reportNetworkFailure();
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: "We couldn't reach the server. Check your connection and try again.",
      details: error,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

async function parseResponse<T>(
  response: Response,
  { schema, alwaysValidate }: RequestOptions<T>,
): Promise<T> {
  if (!response.ok) {
    throw await toApiError(response);
  }
  if (response.status === 204) {
    return undefined as T;
  }

  const payload: unknown = await response.json().catch(() => undefined);
  if (!schema || (import.meta.env.PROD && !alwaysValidate)) {
    return payload as T;
  }

  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new ApiError({
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: fallbackErrorMessage(500),
      details: result.error.issues,
    });
  }
  return result.data;
}

async function toApiError(response: Response): Promise<ApiError> {
  const payload: unknown = await response.json().catch(() => undefined);
  const envelope = ApiErrorEnvelopeSchema.safeParse(payload);
  const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'));
  if (envelope.success) {
    return new ApiError({ status: response.status, retryAfterSeconds, ...envelope.data.error });
  }
  return new ApiError({
    status: response.status,
    code: `HTTP_${response.status}`,
    message: fallbackErrorMessage(response.status),
    retryAfterSeconds,
  });
}
