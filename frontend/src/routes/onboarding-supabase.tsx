import { Loader2 } from 'lucide-react';
import { Navigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useConnectSupabaseAccount } from '@/features/backend/api';
import { Problem, SupabaseCosts } from '@/features/backend/ConnectSteps';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import { SetupContinue, SetupDone, SetupShell, SetupSkip } from '@/features/onboarding/SetupShell';
import { useSetup } from '@/features/onboarding/use-setup';

/**
 * EXTERNAL-BACKEND-PLAN EB6.8: the second step after sign-up: approve your own Supabase, or do it later. There's no
 * project yet, so this only connects the account; each project picks its Supabase project in its own tab.
 */
export function Component() {
  const setup = useSetup();
  const { connect, busy, error } = useConnectSupabaseAccount();
  const [params] = useSearchParams();
  if (!setup.hasSupabase) return <Navigate to={setup.afterSupabase} replace />;

  return (
    <SetupShell
      setup={setup}
      step="supabase"
      title="Connect Supabase"
      description={
        setup.organization
          ? 'That’s done. When a project needs a database, make or pick one in its Supabase tab.'
          : 'Supabase opens, you approve, and you’re back here. No account there yet? You can make one on the way, free.'
      }
      why="It’s where your app keeps its data: accounts, bookings, uploaded files. It’s your own account, so the data stays yours. A site with only pages and a contact form doesn’t need it."
    >
      {setup.checkingSupabase ? (
        <Skeleton className="mt-5 h-12 w-full rounded-xl" />
      ) : setup.organization ? (
        <>
          <SetupDone icon={<SupabaseMark className="size-5" />}>
            {setup.organization} connected
          </SetupDone>
          <SetupContinue to={setup.afterSupabase} />
        </>
      ) : (
        <>
          {params.has('cancelled') && !busy && !error && (
            <output className="mt-5 block animate-rise text-[13px] text-muted-foreground motion-reduce:animate-none">
              Supabase wasn’t approved, so nothing changed. Try again, or do it later.
            </output>
          )}
          <Button type="button" className="mt-5 w-full" onClick={connect} disabled={busy}>
            {busy && <Loader2 aria-hidden className="animate-spin" />}
            {busy ? 'Opening Supabase' : 'Connect Supabase'}
          </Button>
          <div className="mt-3 flex flex-col gap-2 text-center">
            {error && <Problem error={error} />}
            <SupabaseCosts />
          </div>
          <SetupSkip to={setup.afterSupabase} label="Do it later">
            It’s in every project’s Supabase tab, under Settings.
          </SetupSkip>
        </>
      )}
    </SetupShell>
  );
}
