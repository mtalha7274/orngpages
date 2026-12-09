import { discardHeldPrompt } from '@/features/onboarding/start-from-prompt';
import { refreshAccessToken } from '@/lib/api/http';
import { useAuthStore } from './auth-store';
import { sanitizeNextPath } from './next-path';

/** Refresh this long before the access token expires. */
const REFRESH_LEAD_MS = 60_000;
const REFRESH_RETRY_MS = 30_000;

/** `to`: where the tab that signed in went (e.g. the site an email-verification link started building). */
type AuthBroadcast = { type: 'login'; to?: string } | { type: 'logout' };

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('auth');

/**
 * Resolves the session on boot with a silent refresh (the refresh token is an httpOnly cookie).
 * Offline or server errors keep the status `loading` and flag `sessionCheckFailed` so the owner can retry.
 */
export async function bootstrapSession(): Promise<void> {
  useAuthStore.setState({ status: 'loading', sessionCheckFailed: false });
  try {
    // true: session restored; false: not signed in (the store is cleared either way).
    await refreshAccessToken();
  } catch {
    useAuthStore.setState({ sessionCheckFailed: true });
  }
}

/** Reads the `exp` claim (ms since epoch) without verifying the token; the server does that. */
export function decodeTokenExpiry(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) {
    return null;
  }
  try {
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const claims: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    return typeof claims === 'object' &&
      claims !== null &&
      'exp' in claims &&
      typeof claims.exp === 'number'
      ? claims.exp * 1000
      : null;
  } catch {
    return null;
  }
}

/** Refreshes shortly before the access token expires; paused while the tab is hidden. Returns a cleanup. */
export function startProactiveRefresh(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const refreshNow = () => {
    refreshAccessToken().catch(() => {
      timer = setTimeout(refreshNow, REFRESH_RETRY_MS);
    });
  };

  const schedule = () => {
    clearTimeout(timer);
    const { accessToken, status } = useAuthStore.getState();
    const expiresAt = accessToken ? decodeTokenExpiry(accessToken) : null;
    if (status !== 'authenticated' || !expiresAt || document.visibilityState === 'hidden') {
      return;
    }
    timer = setTimeout(refreshNow, Math.max(expiresAt - REFRESH_LEAD_MS - Date.now(), 0));
  };

  const unsubscribe = useAuthStore.subscribe((state, previous) => {
    if (state.accessToken !== previous.accessToken) {
      schedule();
    }
  });
  document.addEventListener('visibilitychange', schedule);
  schedule();

  return () => {
    clearTimeout(timer);
    unsubscribe();
    document.removeEventListener('visibilitychange', schedule);
  };
}

export function broadcastAuthEvent(event: AuthBroadcast) {
  // BroadcastChannel is same-origin by definition; there is no targetOrigin argument.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  channel?.postMessage(event);
}

function isAuthBroadcast(data: unknown): data is AuthBroadcast {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    (data.type === 'logout' ||
      (data.type === 'login' && (!('to' in data) || typeof data.to === 'string')))
  );
}

/**
 * Logout in one tab logs out every tab; login in one tab restores the session in the others. A login that names
 * where it went (the verification link, opened in a new tab) reloads a signed-out tab there too, so the
 * "check your inbox" tab doesn't sit stale beside the one building the site.
 */
export function listenToOtherTabs(): () => void {
  if (!channel) {
    return () => undefined;
  }
  const onMessage = ({ data }: MessageEvent) => {
    if (!isAuthBroadcast(data)) {
      return;
    }
    if (data.type === 'logout') {
      useAuthStore.getState().clearSession();
    } else if (useAuthStore.getState().status !== 'authenticated') {
      if (data.to === undefined) {
        void bootstrapSession();
        return;
      }
      // The other tab already started this tab's held description; it must not start again here.
      discardHeldPrompt();
      window.location.assign(sanitizeNextPath(data.to));
    }
  };
  channel.addEventListener('message', onMessage);
  return () => channel.removeEventListener('message', onMessage);
}
