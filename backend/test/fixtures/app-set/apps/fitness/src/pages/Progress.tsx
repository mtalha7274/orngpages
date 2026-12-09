import { useAuth, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import StatTiles from '../components/app/StatTiles';
import { EXERCISES, NAV } from '../nav';

export default function Progress() {
  const { user, loading: authLoading } = useAuth();
  const { records, loading } = useRecords('workouts', { sort: 'day', limit: 100 });

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  const best = (name: string) =>
    records
      .filter((workout) => workout.exercise === name)
      .reduce((top, workout) => Math.max(top, workout.weightKg ?? 0), 0);
  const squats = records.filter((workout) => workout.exercise === 'Squat');
  const first = squats[0]?.weightKg ?? 0;
  const last = squats[squats.length - 1]?.weightKg ?? 0;
  const top = Math.max(1, ...squats.map((workout) => workout.weightKg ?? 0));

  return (
    <AppShell nav={NAV}>
      <PageHeader title="Progress" />
      <div className="space-y-6">
        <StatTiles
          loading={loading}
          stats={[
            { label: 'Workouts', value: records.length },
            {
              label: 'Best squat',
              value: best('Squat') + ' kg',
              change: { text: (last - first).toFixed(1) + ' kg', up: last >= first },
            },
            { label: 'Best deadlift', value: best('Deadlift') + ' kg' },
          ]}
        />
        <section aria-label="Squat over time" className="rounded-xl border border-border p-4">
          <h2 className="mb-3 text-sm font-semibold">Squat</h2>
          <div className="flex h-40 items-end gap-2">
            {squats.map((workout) => (
              <div
                key={workout.id}
                className="flex-1 rounded-t bg-primary"
                style={{ height: ((workout.weightKg ?? 0) / top) * 100 + '%' }}
                title={workout.day + ': ' + workout.weightKg + ' kg'}
              />
            ))}
          </div>
        </section>
        <p className="text-sm text-muted-foreground">Tracking {EXERCISES.length} exercises.</p>
      </div>
    </AppShell>
  );
}
