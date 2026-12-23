import { CalendarCheck, Image, Loader2, type LucideIcon, Users } from 'lucide-react';
import { Navigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useConnectSupabaseAccount } from '@/features/backend/connect';
import { Problem } from '@/features/backend/ConnectSteps';
import { SupabaseMark } from '@/features/backend/SupabaseMark';
import { SETUP_PATHS } from '@/features/onboarding/setup-paths';
import { SetupCard, SetupLink, SetupStep } from '@/features/onboarding/SetupStep';
import { useSetupContext } from '@/features/onboarding/use-setup';
import { cn } from '@/lib/utils';

const BACK = { label: 'Back', to: SETUP_PATHS.ai };

const KEEPS: { icon: LucideIcon; label: string; tint: string }[] = [
  { icon: Users, label: 'Customers', tint: 'bg-(--sun-violet)/45' },
  { icon: CalendarCheck, label: 'Bookings', tint: 'bg-(--sun-peach)/60' },
  { icon: Image, label: 'Files', tint: 'bg-(--sun-pink)/50' },
];

/**
 * EXTERNAL-BACKEND-PLAN EB6.8: the second step after sign-up: approve your own Supabase, or do it later. There's no
 * project yet, so this only connects the account; each project picks its Supabase project in its own tab.
 */
export function Component() {
  const { setup } = useSetupContext();
  const { connect, busy, finishing, cancelled, error } = useConnectSupabaseAccount();
  if (!setup.hasSupabase) return <Navigate to={setup.afterSupabase} replace />;

  if (setup.organization) {
    return (
      <SetupStep
        link={<SetupLink done logo={<SupabaseMark className="size-8" />} />}
        title="Supabase is connected"
        line="Your data stays in your own account."
        back={BACK}
        next={setup.afterSupabase}
      />
    );
  }
  return (
    <SetupStep
      link={<SetupLink logo={<SupabaseMark className="size-8" />} />}
      title="Connect Supabase"
      line="It keeps your app’s data, in your own account."
      back={BACK}
      skip={{ label: 'Do it later', to: setup.afterSupabase }}
    >
      <SetupCard>
        <ul className="grid grid-cols-3 gap-3">
          {KEEPS.map(({ icon: Icon, label, tint }) => (
            <li
              key={label}
              className="flex flex-col items-center gap-3 py-3 text-[0.9375rem] font-medium"
            >
              <span className={cn('grid size-14 place-items-center rounded-2xl', tint)}>
                <Icon aria-hidden className="size-6.5" strokeWidth={1.75} />
              </span>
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
          {finishing ? 'Connecting Supabase' : busy ? 'Opening Supabase' : 'Connect Supabase'}
        </Button>
        {error ? (
          <Problem error={error} />
        ) : cancelled && !busy ? (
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
    </SetupStep>
  );
}
