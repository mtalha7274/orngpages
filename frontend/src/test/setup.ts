import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { EDITION } from '@edition';
import { setEdition } from '@/edition/registry';
import { useAuthStore } from '@/features/auth/auth-store';
import { clearChatRegistry } from '@/features/agent/chat-registry';
import { useLiveStore } from '@/features/agent/live-store';
import { useNetworkStore } from '@/lib/network-status';
import { resetMockDb } from './msw/db';
import { server } from './msw/server';
import { installMatchMedia, resetViewport } from './viewport';

// OPEN-SOURCE-PLAN OS1.3.7: tests run with the edition this checkout builds (hosted here).
setEdition(EDITION);
installMatchMedia();
window.scrollTo = () => undefined;
// `findBy…` and `waitFor` wait up to 1 s by default, too short when `pnpm test` runs every package at once.
configure({ asyncUtilTimeout: 3000 });

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));

const signedOut = {
  status: 'anonymous',
  accessToken: null,
  user: null,
  sessionCheckFailed: false,
} as const;

beforeEach(() => {
  resetMockDb();
  useAuthStore.setState(signedOut);
  useLiveStore.getState().reset();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetViewport();
  useAuthStore.setState(signedOut);
  useNetworkStore.setState({ browserOnline: true, requestsFailing: false });
  useLiveStore.getState().reset();
  clearChatRegistry();
});

afterAll(() => server.close());
