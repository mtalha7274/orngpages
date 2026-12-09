import { useOwnershipSync } from '@/features/projects/use-ownership-sync';
import { useProjectSync } from '@/features/projects/use-project-sync';
import { useEffect } from 'react';
import { Outlet, ScrollRestoration } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { EventsConnectionBanner } from '@/components/common/EventsConnectionBanner';
import { OfflineBanner } from '@/components/common/OfflineBanner';
import { ImpersonationBanner } from '@/features/auth/components/ImpersonationBanner';
import { edition } from '@/edition/registry';
import { useDomainSync } from '@/features/domains/use-domain-sync';
import { useOpenCreatedProject } from '@/features/mcp/use-open-created-project';
import { useNotificationPermissionPrompt } from '@/features/notifications/use-notification-permission-prompt';
import { useUnreadCount } from '@/features/notifications/use-unread-count';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { useRouteFocus } from '@/hooks/use-route-focus';
import { setFaviconDot } from '@/lib/favicon';
import { dismissLayersOnFrameFocus } from '@/lib/frame-dismiss';
import { listenToSystemTheme } from '@/lib/theme';
import { listenToBrowserConnectivity } from '@/lib/network-status';
import { PrerenderHandoff } from './PrerenderHandoff';

export function RootLayout() {
  // OPEN-SOURCE-PLAN OS1.3.7: the hosted product's plan banner and subscription sync; none self-hosted.
  const BillingExtras = edition().billing?.RootExtras;
  const unreadCount = useUnreadCount();
  useDocumentTitle(unreadCount);
  useRouteFocus();
  useNotificationPermissionPrompt();
  useDomainSync();
  useProjectSync();
  useOpenCreatedProject();
  const ownershipRevoked = useOwnershipSync();
  useEffect(() => listenToBrowserConnectivity(), []);
  useEffect(() => dismissLayersOnFrameFocus(), []);
  useEffect(() => listenToSystemTheme(), []);
  useEffect(() => setFaviconDot(unreadCount > 0), [unreadCount]);

  return (
    // Signed-in pages (the sidebar's shell) fill exactly one screen and scroll inside; public pages grow below the
    // banners. The shell clips: a stray menu, focus jump or restored scroll position can't move the whole page
    // (the page itself is locked too, in globals.css).
    <div className="flex min-h-dvh flex-col has-[[data-layout=shell]]:h-dvh has-[[data-layout=shell]]:overflow-clip">
      {/* These two first: their layout effects must run before the page's (see PrerenderHandoff). */}
      <ScrollRestoration />
      <PrerenderHandoff />
      <ImpersonationBanner />
      <OfflineBanner />
      <EventsConnectionBanner />
      {BillingExtras && <BillingExtras />}
      {ownershipRevoked ? <FullPageSpinner /> : <Outlet />}
    </div>
  );
}
