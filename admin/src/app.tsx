import type { AdminMe, AdminMeta } from '@repo/shared/admin';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { EDITION } from '@edition';
import { EditionPagesContext } from '@/components/entity-link';
import { Layout } from '@/components/layout';
import { SignInEnded } from '@/components/sign-in-ended';
import { ErrorBox, Spinner } from '@/components/ui';
import { ACCESS_ENDED_EVENT, api, ApiError, SIGNED_OUT_EVENT } from '@/lib/api';
import { MetaContext } from '@/lib/meta';
import { AuditPage } from '@/pages/audit';
import { AiSettingsPage } from '@/pages/ai-settings';
import { FeaturesPage } from '@/pages/features';
import { Login } from '@/pages/login';
import { QualityPage } from '@/pages/quality';
import { RunsPage } from '@/pages/runs';
import { SystemPage } from '@/pages/system';
import { UsagePage } from '@/pages/usage';

const ME_KEY = ['me'];

/** The admin, under a line that says so when the sign-in in front of it ended: whatever was open stays as it was. */
function Shell() {
  const [accessEnded, setAccessEnded] = useState(false);
  useEffect(() => {
    const ended = () => setAccessEnded(true);
    window.addEventListener(ACCESS_ENDED_EVENT, ended);
    return () => window.removeEventListener(ACCESS_ENDED_EVENT, ended);
  }, []);
  return (
    <>
      {accessEnded && <SignInEnded />}
      <SignedIn />
    </>
  );
}

function SignedIn() {
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await api<AdminMe>('/me');
      } catch (error) {
        // Signed out (401), or the admin login isn't configured here (404): show the sign-in page.
        if (error instanceof ApiError && (error.status === 401 || error.status === 404)) {
          return null;
        }
        throw error;
      }
    },
    retry: false,
    // Coming back to a tab left open is when a sign-in has ended: say it then, not at the next click.
    refetchOnWindowFocus: true,
  });
  const meta = useQuery({
    queryKey: ['meta'],
    queryFn: () => api<AdminMeta>('/meta'),
    enabled: Boolean(me.data),
    staleTime: Number.POSITIVE_INFINITY,
  });

  // Only a sign-out the server confirmed shows the sign-in page: otherwise the session is still open.
  const signOut = useMutation({
    mutationFn: () => api('/logout', { method: 'POST' }),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(ME_KEY, null);
    },
  });

  useEffect(() => {
    const signedOut = () => {
      if (!queryClient.getQueryData(ME_KEY)) {
        return;
      }
      queryClient.clear();
      queryClient.setQueryData(ME_KEY, null);
    };
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
  }, [queryClient]);

  if (me.isPending) return <Spinner />;
  // A later check that fails doesn't take the open page away.
  if (me.data === undefined) return <ErrorBox error={me.error} />;
  if (!me.data) {
    return <Login onSignedIn={(signedIn) => queryClient.setQueryData(ME_KEY, signedIn)} />;
  }
  if (meta.isPending) return <Spinner />;
  if (meta.isError) return <ErrorBox error={meta.error} />;

  return (
    <MetaContext value={meta.data}>
      <EditionPagesContext value={EDITION.pages}>
        <Layout
          me={me.data}
          meta={meta.data}
          onSignOut={() => signOut.mutate()}
          signOutError={signOut.error}
        />
      </EditionPagesContext>
    </MetaContext>
  );
}

export const router = createBrowserRouter([
  {
    Component: Shell,
    children: [
      // The edition's own pages (OPEN-SOURCE-PLAN OS1.3); without an index page of its own, the admin opens at home.
      ...EDITION.routes,
      ...(EDITION.routes.some((route) => route.index)
        ? []
        : [{ index: true, element: <Navigate replace to={EDITION.nav.pages.home} /> }]),
      { path: 'features', Component: FeaturesPage },
      { path: 'ai-settings', Component: AiSettingsPage },
      { path: 'usage', Component: UsagePage },
      { path: 'quality', Component: QualityPage },
      { path: 'runs', Component: RunsPage },
      { path: 'audit', Component: AuditPage },
      { path: 'system', Component: SystemPage },
      // A page this edition doesn't have (a hosted link opened self-hosted): the admin's home.
      { path: '*', element: <Navigate replace to={EDITION.nav.pages.home} /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
