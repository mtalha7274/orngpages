import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, testSession } from '@/test/fixtures';
import { server } from '@/test/msw/server';
import { useAuthStore } from './auth-store';
import {
  bootstrapSession,
  decodeTokenExpiry,
  listenToOtherTabs,
  startProactiveRefresh,
} from './session';

const base64Url = (value: object) =>
  btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const tokenExpiringAt = (ms: number) =>
  `${base64Url({ alg: 'HS256' })}.${base64Url({ sub: 'user-1', exp: Math.floor(ms / 1000) })}.sig`;

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('decodeTokenExpiry', () => {
  it('reads the exp claim in milliseconds', () => {
    expect(decodeTokenExpiry(tokenExpiringAt(2_000_000_000_000))).toBe(2_000_000_000_000);
  });

  it('returns null for malformed tokens', () => {
    expect(decodeTokenExpiry('not-a-jwt')).toBeNull();
    expect(decodeTokenExpiry('a.@@@.c')).toBeNull();
  });
});

describe('bootstrapSession', () => {
  it('restores the session from the refresh cookie', async () => {
    server.use(http.post(apiUrl('/auth/refresh'), () => HttpResponse.json(testSession)));
    await bootstrapSession();
    expect(useAuthStore.getState()).toMatchObject({
      status: 'authenticated',
      accessToken: 'access-token-1',
    });
  });

  it('marks the owner signed out when there is no session', async () => {
    await bootstrapSession(); // default handler answers 401
    expect(useAuthStore.getState().status).toBe('anonymous');
  });

  it('keeps waiting and flags the failure when the server is unreachable', async () => {
    server.use(http.post(apiUrl('/auth/refresh'), () => HttpResponse.error()));
    await bootstrapSession();
    expect(useAuthStore.getState()).toMatchObject({ status: 'loading', sessionCheckFailed: true });
  });
});

describe('startProactiveRefresh', () => {
  it('refreshes about a minute before the token expires, and not while the tab is hidden', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let refreshes = 0;
    server.use(
      http.post(apiUrl('/auth/refresh'), () => {
        refreshes += 1;
        return HttpResponse.json({
          ...testSession,
          accessToken: tokenExpiringAt(Date.now() + 15 * 60_000),
        });
      }),
    );
    useAuthStore
      .getState()
      .setSession({ ...testSession, accessToken: tokenExpiringAt(Date.now() + 2 * 60_000) });
    const stop = startProactiveRefresh();

    await vi.advanceTimersByTimeAsync(59_000);
    expect(refreshes).toBe(0);

    await vi.advanceTimersByTimeAsync(2_000);
    await vi.waitFor(() => expect(refreshes).toBe(1));

    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(refreshes).toBe(1);

    stop();
  });
});

describe('listenToOtherTabs', () => {
  it('signs this tab out when another tab logs out', async () => {
    useAuthStore.getState().setSession(testSession);
    const stop = listenToOtherTabs();
    const otherTab = new BroadcastChannel('auth');

    // BroadcastChannel is same-origin; there is no targetOrigin argument.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    otherTab.postMessage({ type: 'logout' });

    await vi.waitFor(() => expect(useAuthStore.getState().status).toBe('anonymous'));
    otherTab.close();
    stop();
  });
});

describe('bootstrapSession with other client errors', () => {
  it('treats any 4xx from refresh as signed out, not as a connection problem', async () => {
    server.use(
      http.post(apiUrl('/auth/refresh'), () =>
        HttpResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 }),
      ),
    );
    await bootstrapSession();
    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      sessionCheckFailed: false,
    });
  });
});
