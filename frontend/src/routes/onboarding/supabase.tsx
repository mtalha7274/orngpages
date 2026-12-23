import { CalendarCheck, Image, Loader2, type LucideIcon, Users } from 'lucide-react';
import { Navigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { useConnectSupabaseAccount } from '@/features/backend/api';
import { Problem } from '@/features/backend/ConnectSteps';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import {
  SetupCard,
  SetupContinue,
  SetupSkip,
  SetupStep,
  SetupTick,
} from '@/features/onboarding/SetupStep';
import { useSetupContext } from '@/features/onboarding/use-setup';

const KEEPS: { icon: LucideIcon; label: string }[] = [
  { icon: Users, label: 'Customers' },
  { icon: CalendarCheck, label: 'Bookings' },
  { icon: Image, label: 'Files' },
];

/**
 * EXTERNAL-BACKEND-PLAN EB6.8: the second step after sign-up: approve your own Supabase, or do it later. There's no
 * project yet, so this only connects the account; each project picks its Supabase project in its own tab.
 */
export function Component() {
  const { setup } = useSetupContext();
  const { connect, busy, error } = useConnectSupabaseAccount();
  const [params] = useSearchParams();
  if (!setup.hasSupabase) return <Navigate to={setup.afterSupabase} replace />;

  if (setup.organization) {
    return (
      <SetupStep
        key="done"
        icon={<SetupTick />}
        title="Supabase is connected"
        line="Your data stays in your own account."
      >
        <SetupContinue to={setup.afterSupabase} />
      </SetupStep>
    );
  }
  return (
    <SetupStep
      key="connect"
      title="Connect Supabase"
      line="It keeps your app’s data, in your own account."
    >
      <SetupCard>
        <ul className="grid grid-cols-3 gap-3">
          {KEEPS.map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="flex flex-col items-center gap-2.5 rounded-xl bg-mist px-2 py-5 text-sm font-medium"
            >
              <Icon aria-hidden className="size-6" strokeWidth={1.75} />
              {label}
            </li>
          ))}
        </ul>
        <Button type="button" size="lg" className="w-full" onClick={connect} disabled={busy}>
          {busy ? (
            <Loader2 aria-hidden className="animate-spin" />
          ) : (
            <SupabaseMark className="size-5" />
          )}
          {busy ? 'Opening Supabase' : 'Connect Supabase'}
        </Button>
        {error ? (
          <Problem error={error} />
        ) : params.has('cancelled') && !busy ? (
          <output className="animate-rise text-center text-sm motion-reduce:animate-none">
            Supabase wasn’t approved. Try again, or do it later.
          </output>
        ) : (
          // EB1.1: Supabase sends nobody else back, so it's said before leaving.
          <p className="text-center text-sm text-muted-foreground">
            Free to start. On a team, its owner or an admin approves.
          </p>
        )}
      </SetupCard>
      <SetupSkip to={setup.afterSupabase}>Do it later</SetupSkip>
    </SetupStep>
  );
}
