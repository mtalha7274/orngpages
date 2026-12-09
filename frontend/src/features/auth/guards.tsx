import {
  type MiddlewareFunction,
  Navigate,
  Outlet,
  redirect,
  useLocation,
  useNavigation,
  useSearchParams,
} from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { useAuthStore, waitForAuthStatus } from './auth-store';
import { loginPathFor, sanitizeNextPath } from './next-path';

/** Runs before any protected loader, so no API calls fire for signed-out visitors. */
export const requireAuthMiddleware: MiddlewareFunction = async ({ request }) => {
  if ((await waitForAuthStatus()) !== 'authenticated') {
    throw redirect(loginPathFor(new URL(request.url)));
  }
};

export const requireGuestMiddleware: MiddlewareFunction = async ({ request }) => {
  if ((await waitForAuthStatus()) === 'authenticated') {
    throw redirect(sanitizeNextPath(new URL(request.url).searchParams.get('next')));
  }
};

/**
 * Keeps protected screens reactive: an expired session or sign-out in another tab redirects right away.
 * While an explicit navigation is running (e.g. logout → /login), it waits instead of racing it.
 */
export function RequireAuth() {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  const navigation = useNavigation();

  if (status === 'authenticated') {
    return <Outlet />;
  }
  if (status === 'anonymous' && navigation.state === 'idle') {
    return <Navigate to={loginPathFor(location)} replace />;
  }
  return <FullPageSpinner />;
}

export function RequireGuest() {
  const status = useAuthStore((state) => state.status);
  const [searchParams] = useSearchParams();
  const navigation = useNavigation();

  if (status === 'anonymous') {
    return <Outlet />;
  }
  if (status === 'authenticated' && navigation.state === 'idle') {
    return <Navigate to={sanitizeNextPath(searchParams.get('next'))} replace />;
  }
  return <FullPageSpinner />;
}
