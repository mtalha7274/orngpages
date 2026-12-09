import type { AuthSession, SessionUser } from '@repo/shared';

/** ADMIN-PLAN A4.4: set while our team is signed in as this owner ("Open as user"). */
export type Impersonation = NonNullable<AuthSession['impersonation']>;
import { create } from 'zustand';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  /** `loading` until the boot-time silent refresh resolves (F2.1.1). */
  status: AuthStatus;
  /** In memory only: never persisted to localStorage. */
  accessToken: string | null;
  user: SessionUser | null;
  impersonation: Impersonation | null;
  /** The boot refresh failed for a reason other than "not signed in" (offline, server error). */
  sessionCheckFailed: boolean;
  setSession: (session: AuthSession) => void;
  setUser: (user: SessionUser) => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  status: 'loading',
  accessToken: null,
  user: null,
  impersonation: null,
  sessionCheckFailed: false,
  setSession: ({ accessToken, user, impersonation }) =>
    set({
      status: 'authenticated',
      accessToken,
      user,
      impersonation: impersonation ?? null,
      sessionCheckFailed: false,
    }),
  setUser: (user) => set({ user }),
  clearSession: () =>
    set({
      status: 'anonymous',
      accessToken: null,
      user: null,
      impersonation: null,
      sessionCheckFailed: false,
    }),
}));

/**
 * A hint for `BOOT_SCRIPT` (src/cloud/prerender/render.tsx), not a credential: a visitor who was signed in last time sees the app's loading screen on
 * `/` instead of the prerendered landing page, while the app checks the session and opens their projects. Kept in step
 * with the session; a wrong hint only shows the logo until the app knows.
 */
export const SIGNED_IN_HINT_KEY = 'orngpages-signed-in';

useAuthStore.subscribe((state, previous) => {
  if (state.status === previous.status || state.status === 'loading') {
    return;
  }
  try {
    if (state.status === 'authenticated') {
      localStorage.setItem(SIGNED_IN_HINT_KEY, '1');
    } else {
      localStorage.removeItem(SIGNED_IN_HINT_KEY);
    }
  } catch {
    // Storage blocked: the landing page shows first, as before.
  }
});

/** Resolves once the session status is known. */
export function waitForAuthStatus(): Promise<Exclude<AuthStatus, 'loading'>> {
  const { status } = useAuthStore.getState();
  if (status !== 'loading') {
    return Promise.resolve(status);
  }
  return new Promise((resolve) => {
    const unsubscribe = useAuthStore.subscribe((state) => {
      if (state.status !== 'loading') {
        unsubscribe();
        resolve(state.status);
      }
    });
  });
}
