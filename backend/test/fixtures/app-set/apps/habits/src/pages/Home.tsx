import { Link, useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import { Check, Sprout } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import ListItem from '../components/app/ListItem';
import LoadingList from '../components/app/LoadingList';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { dayKey, streak } from '../habits';
import { NAV } from '../nav';

export default function Home() {
  const { user, loading: authLoading } = useAuth();
  const habits = useRecords('habits', { where: { archived: false }, sort: 'name', limit: 50 });
  const checkins = useRecords('checkins', { sort: '-day', limit: 100 });
  const tick = useMutation('checkins');
  const untick = useMutation('checkins');

  if (authLoading) return null;
  if (!user)
    return <SignInCard title="Build better days" description="Sign in to track your habits." />;

  const today = dayKey(new Date());
  const doneToday = checkins.records.filter((checkin) => checkin.day === today);

  return (
    <AppShell nav={NAV}>
      <PageHeader
        title="Today"
        description={doneToday.length + ' of ' + habits.records.length + ' done'}
      />
      {habits.loading ? (
        <LoadingList rows={4} />
      ) : habits.records.length === 0 ? (
        <EmptyState
          icon={Sprout}
          title="No habits yet"
          action={
            <Button asChild>
              <Link to="/new">Add a habit</Link>
            </Button>
          }
        />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {habits.records.map((habit) => {
            const days = checkins.records
              .filter((checkin) => checkin.habitId === habit.id)
              .map((checkin) => checkin.day);
            const done = doneToday.find((checkin) => checkin.habitId === habit.id);
            return (
              <li key={habit.id} className="flex items-center gap-3 pr-3">
                <div className="flex-1">
                  <ListItem
                    title={(habit.emoji ? habit.emoji + ' ' : '') + habit.name}
                    subtitle={streak(days) + ' day streak'}
                  />
                </div>
                <Button
                  size="icon"
                  variant={done ? 'default' : 'outline'}
                  aria-label={done ? 'Undo ' + habit.name : 'Done ' + habit.name}
                  disabled={tick.pending || untick.pending}
                  onClick={() =>
                    done
                      ? void untick.remove(done.id)
                      : void tick.create({ ownerId: user.id, habitId: habit.id, day: today })
                  }
                >
                  <Check className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </AppShell>
  );
}
