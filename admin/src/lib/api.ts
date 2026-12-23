/** Every admin call goes through here: same-origin `/api/v1/admin` (proxied), the session cookie, and the
 * `x-admin-request` header the API requires as CSRF protection. */
const BASE = `${import.meta.env.VITE_API_BASE_URL ?? '/api/v1'}/admin`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string | null,
    readonly details: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const SIGNED_OUT_EVENT = 'admin:signed-out';

/** The sign-in in front of the admin (Cloudflare Access) ended: only loading the page again brings it back. */
export const ACCESS_ENDED_EVENT = 'admin:access-ended';

/** The API's answer when a request arrives without Access' token (`backend/src/admin/cf-access.ts`). */
const ACCESS_REQUIRED = 'ACCESS_REQUIRED';

const UNREACHABLE = 'Couldn’t reach the server. Check your connection and try again.';

function accessEnded(): ApiError {
  window.dispatchEvent(new Event(ACCESS_ENDED_EVENT));
  return new ApiError(0, 'Your sign-in expired. Reload the page.', ACCESS_REQUIRED, null);
}

type QueryValue = string | number | boolean | null | undefined;

export function buildQuery(query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

async function send(
  path: string,
  init: { method?: string; body?: unknown; query?: Record<string, QueryValue> } = {},
): Promise<Response> {
  const response = await fetch(`${BASE}${path}${buildQuery(init.query)}`, {
    method: init.method ?? 'GET',
    // The API never redirects. Cloudflare Access does, to its own site, once its sign-in expires: following it would
    // fail with nothing to tell it from a lost connection.
    redirect: 'manual',
    // `include`: in prod the API may be its own origin (api.<domain>); it's the same site, so the cookie goes.
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'x-admin-request': '1',
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }).catch(() => {
    throw new ApiError(0, UNREACHABLE, null, null);
  });
  if (response.type === 'opaqueredirect') throw accessEnded();
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      message?: string | string[];
      code?: string;
      details?: unknown;
      error?: { message?: string; code?: string; details?: unknown };
    } | null;
    const source = payload?.error ?? payload;
    const fieldErrors = (source?.details as { fieldErrors?: Record<string, string[]> } | undefined)
      ?.fieldErrors;
    const base = Array.isArray(source?.message)
      ? source.message.join(', ')
      : (source?.message ?? `Request failed (${response.status})`);
    const message = fieldErrors
      ? `${base} ${Object.entries(fieldErrors)
          .map(([field, errors]) => `${field}: ${errors.join(', ')}`)
          .join('; ')}`
      : base;
    if (response.status === 403 && source?.code === ACCESS_REQUIRED) throw accessEnded();
    // `/me` answers the "am I signed in?" question itself; any other 401 means the session just ended.
    if (response.status === 401 && path !== '/login' && path !== '/me') {
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    }
    throw new ApiError(response.status, message, source?.code ?? null, source?.details ?? null);
  }
  return response;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; query?: Record<string, QueryValue> } = {},
): Promise<T> {
  const response = await send(path, init);
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });

/** CSV exports need the admin header too, so they're fetched and saved rather than linked. */
export async function downloadCsv(path: string, query: Record<string, QueryValue>): Promise<void> {
  const response = await send(path, { query: { ...query, format: 'csv', page: undefined } });
  const blob = await response.blob();
  const name =
    /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ??
    'export.csv';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
