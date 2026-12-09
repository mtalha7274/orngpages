import { useAuth, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DataTable from '../components/app/DataTable';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import StatTiles from '../components/app/StatTiles';
import { dayKey, streak } from '../habits';
import { NAV } from '../nav';

export default function Streaks() {
  const { user, loading: authLoading } = useAuth();
  const habits = useRecords('habits', { limit: 50 });
  const checkins = useRecords('checkins', { sort: '-day', limit: 100 });

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 6);
  const thisWeek = checkins.records.filter((checkin) => checkin.day >= dayKey(weekAgo));
  const rows = habits.records.map((habit) => {
    const days = checkins.records
      .filter((checkin) => checkin.habitId === habit.id)
      .map((checkin) => checkin.day);
    return {
      id: habit.id,
      name: habit.name,
      streak: streak(days),
      week: thisWeek.filter((checkin) => checkin.habitId === habit.id).length,
      goal: habit.timesPerWeek ?? 7,
    };
  });
  const best = rows.reduce((top, row) => Math.max(top, row.streak), 0);

  return (
    <AppShell nav={NAV}>
      <PageHeader title="Streaks" />
      <div className="space-y-6">
        <StatTiles
          loading={habits.loading || checkins.loading}
          stats={[
            { label: 'Best streak', value: best + ' days' },
            { label: 'Ticks this week', value: thisWeek.length },
          ]}
        />
        <DataTable
          caption="Habits"
          rows={rows}
          loading={habits.loading}
          getKey={(row) => row.id}
          columns={[
            {
              key: 'name',
              label: 'Habit',
              render: (row) => row.name,
              sortValue: (row) => row.name,
            },
            {
              key: 'streak',
              label: 'Streak',
              align: 'right',
              render: (row) => row.streak,
              sortValue: (row) => row.streak,
            },
            {
              key: 'week',
              label: 'This week',
              align: 'right',
              render: (row) => row.week + ' / ' + row.goal,
            },
          ]}
        />
      </div>
    </AppShell>
  );
}
