import type { Query } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/errors';
import { createQueryClient, shouldRefetchOnFocus, shouldRetryRequest } from './query-client';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn<(message: string) => void>() }));
vi.mock('@/lib/toast', () => ({ toast: { error: toastError } }));

const query = (queryKey: unknown[]) => ({ queryKey }) as unknown as Query;
const error = (status: number, code = `HTTP_${status}`) =>
  new ApiError({ status, code, message: 'Nope' });

describe('shouldRetryRequest', () => {
  it('retries network errors and 5xx responses up to twice', () => {
    expect(shouldRetryRequest(0, error(0, 'NETWORK_ERROR'))).toBe(true);
    expect(shouldRetryRequest(1, error(503))).toBe(true);
    expect(shouldRetryRequest(2, error(503))).toBe(false);
  });

  it('never retries client errors, cancellations or unknown errors', () => {
    expect(shouldRetryRequest(0, error(404))).toBe(false);
    expect(shouldRetryRequest(0, error(0, 'ABORTED'))).toBe(false);
    expect(shouldRetryRequest(0, new Error('boom'))).toBe(false);
  });
});

describe('shouldRefetchOnFocus', () => {
  it('refetches the preview and notifications only', () => {
    expect(shouldRefetchOnFocus(query(['projects', 'p1', 'code', 'preview']))).toBe(true);
    expect(shouldRefetchOnFocus(query(['notifications']))).toBe(true);
    expect(shouldRefetchOnFocus(query(['projects', 'p1', 'domain']))).toBe(false);
    expect(shouldRefetchOnFocus(query(['projects']))).toBe(false);
  });
});

describe('global mutation errors', () => {
  it('toasts the API message unless the mutation opts out', async () => {
    const client = createQueryClient();
    const failing = () => Promise.reject(error(422, 'INVALID'));

    await client
      .getMutationCache()
      .build(client, { mutationFn: failing })
      .execute(undefined)
      .catch(() => undefined);
    expect(toastError).toHaveBeenCalledWith('Nope');

    toastError.mockClear();
    await client
      .getMutationCache()
      .build(client, { mutationFn: failing, meta: { suppressErrorToast: true } })
      .execute(undefined)
      .catch(() => undefined);
    expect(toastError).not.toHaveBeenCalled();
  });
});
