import type { McpHostId } from '@repo/shared/mcp';
import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { MarketingBrand } from '@/components/marketing/MarketingBrand';
import { MarketingShell } from '@/components/marketing/MarketingShell';
import { Button } from '@/components/ui/button';
import { useCurrentUser, useLogout } from '@/features/auth/hooks';
import { readHostChoice, saveHostChoice } from '@/features/mcp/host-choice';
import { setupStepOf } from '@/features/onboarding/setup-paths';
import { SetupRail } from '@/features/onboarding/SetupRail';
import { SetupStage } from '@/features/onboarding/SetupStage';
import { type SetupContext, useSetup } from '@/features/onboarding/use-setup';

/**
 * The steps after sign-up, full screen (you, 2026-12-23): the progress on top, one thing to
 * do on the left, and on the right a picture of the setup that fills in as things connect. The picture stays put from
 * step to step; only the left side changes.
 */
export function SetupLayout() {
  const { pathname } = useLocation();
  const userId = useCurrentUser()?.id;
  const setup = useSetup();
  const logout = useLogout();
  const [host, setHost] = useState<McpHostId | null>(() => readHostChoice(userId));
  const [guideAt, setGuideAt] = useState(0);
  if (!setup.ready) return <FullPageSpinner />;

  const step = setupStepOf(pathname);
  const context: SetupContext = {
    setup,
    host,
    pickHost: (id) => {
      setHost(id);
      setGuideAt(0);
      saveHostChoice(userId, id);
    },
    guideAt,
    setGuideAt,
  };
  return (
    <MarketingShell className="min-h-0">
      <div data-layout="shell" className="flex min-h-0 flex-1 flex-col">
        <header className="flex shrink-0 flex-wrap items-center border-b border-border bg-card px-4 sm:px-8 lg:h-16 lg:flex-nowrap lg:gap-4">
          <div className="flex h-14 flex-1 items-center">
            <MarketingBrand />
          </div>
          {/* On its own line under the brand on narrow screens. */}
          <div className="order-last flex basis-full justify-center pb-3 lg:order-none lg:basis-auto lg:pb-0">
            <SetupRail setup={setup} step={step} />
          </div>
          <div className="flex flex-1 items-center justify-end">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Log out"
              title="Log out"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut aria-hidden />
            </Button>
          </div>
        </header>
        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.94fr)]">
          <main className="flex min-h-0 flex-col">
            <Outlet context={context} />
          </main>
          <SetupStage setup={setup} step={step} host={host} guideAt={guideAt} />
        </div>
      </div>
    </MarketingShell>
  );
}
