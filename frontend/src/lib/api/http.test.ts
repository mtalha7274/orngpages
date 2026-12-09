import { AuthSessionSchema, ProjectSchema } from '@repo/shared';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/features/auth/auth-store';
import { useNetworkStore } from '@/lib/network-status';
import { server } from '@/test/msw/server';
import { apiUrl, buildProject, testSession } from '@/test/fixtures';
import { ApiError } from './errors';
import { apiRequest, setSessionExpiredHandler } from './http';

afterEach(() => setSessionExpiredHandler(() => undefined));

describe('apiRequest', () => {
  it('returns parsed JSON and sends the bearer token', async () => {
    useAuthStore.getState().setSession(testSession);
    let authorization: string | null = null;
    server.use(
      http.get(apiUrl('/projects/project-1'), ({ request }) => {
        authorization = request.headers.get('Authorization');
        return HttpResponse.json(buildProject());
      }),
    );

    await expect(
      apiRequest('/projects/project-1', { schema: ProjectSchema }),
    ).resolves.toMatchObject({
      id: 'project-1',
    });
    expect(authorization).toBe('Bearer access-token-1');
  });

  it('turns the error envelope into an ApiError', async () => {
    server.use(
      http.post(apiUrl('/projects'), () =>
        HttpResponse.json(
          { error: { code: 'PROJECT_LIMIT', message: 'You can have 3 sites.' } },
          { status: 422 },
        ),
      ),
    );

    await expect(apiRequest('/projects', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 422,
      code: 'PROJECT_LIMIT',
      message: 'You can have 3 sites.',
    });
  });

  it('falls back to a friendly message when the body is not an envelope', async () => {
    server.use(
      http.get(apiUrl('/projects'), () => new HttpResponse('upstream error', { status: 502 })),
    );

    const error = await apiRequest('/projects').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, code: 'HTTP_502', isRetryable: true });
  });

  it('rejects responses that do not match the schema', async () => {
    server.use(http.get(apiUrl('/projects/project-1'), () => HttpResponse.json({ id: 42 })));

    await expect(
      apiRequest('/projects/project-1', { schema: ProjectSchema }),
    ).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('refreshes once for concurrent 401s and retries each request with the new token', async () => {
    useAuthStore.getState().setSession({ ...testSession, accessToken: 'expired' });
    let refreshCalls = 0;
    server.use(
      http.post(apiUrl('/auth/refresh'), async () => {
        refreshCalls += 1;
        await delay(20);
        return HttpResponse.json(AuthSessionSchema.parse({ ...testSession, accessToken: 'fresh' }));
      }),
      http.get(apiUrl('/projects/:id'), ({ request, params }) =>
        request.headers.get('Authorization') === 'Bearer fresh'
          ? HttpResponse.json(buildProject({ id: String(params.id) }))
          : HttpResponse.json(
              { error: { code: 'UNAUTHORIZED', message: 'Expired' } },
              { status: 401 },
            ),
      ),
    );

    const results = await Promise.all(
      ['a', 'b', 'c'].map((id) => apiRequest(`/projects/${id}`, { schema: ProjectSchema })),
    );

    expect(results.map((project) => project.id)).toEqual(['a', 'b', 'c']);
    expect(refreshCalls).toBe(1);
    expect(useAuthStore.getState().accessToken).toBe('fresh');
  });

  it('clears the session and reports expiry when the refresh is rejected', async () => {
    useAuthStore.getState().setSession(testSession);
    const onExpired = vi.fn<() => void>();
    setSessionExpiredHandler(onExpired);
    server.use(
      http.get(apiUrl('/projects'), () =>
        HttpResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }, { status: 401 }),
      ),
      http.post(apiUrl('/auth/refresh'), () =>
        HttpResponse.json(
          { error: { code: 'INVALID_REFRESH_TOKEN', message: 'Sign in again' } },
          { status: 401 },
        ),
      ),
    );

    await expect(apiRequest('/projects')).rejects.toMatchObject({ status: 401 });
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().status).toBe('anonymous');
  });

  it('keeps the session when the refresh fails because of the network', async () => {
    useAuthStore.getState().setSession(testSession);
    server.use(
      http.get(apiUrl('/projects'), () =>
        HttpResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }, { status: 401 }),
      ),
      http.post(apiUrl('/auth/refresh'), () => HttpResponse.error()),
    );

    await expect(apiRequest('/projects')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(useAuthStore.getState().status).toBe('authenticated');
  });

  it('reports network failures and clears the flag after the next success', async () => {
    server.use(http.get(apiUrl('/projects'), () => HttpResponse.error()));
    await expect(apiRequest('/projects')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
    });
    expect(useNetworkStore.getState().requestsFailing).toBe(true);

    server.use(http.get(apiUrl('/projects'), () => HttpResponse.json({ items: [] })));
    await apiRequest('/projects');
    expect(useNetworkStore.getState().requestsFailing).toBe(false);
  });

  it('times out slow requests', async () => {
    server.use(
      http.get(apiUrl('/projects'), async () => {
        await delay('infinite');
        return HttpResponse.json({ items: [] });
      }),
    );

    await expect(apiRequest('/projects', { timeoutMs: 50 })).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });
});
