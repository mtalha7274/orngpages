import { useState } from 'react';
import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import { Dumbbell } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import ListItem from '../components/app/ListItem';
import LoadingList from '../components/app/LoadingList';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { EXERCISES, NAV } from '../nav';

export default function Log() {
  const { user, loading: authLoading } = useAuth();
  const { records, loading } = useRecords('workouts', { sort: '-day', limit: 50 });
  const add = useMutation('workouts');
  const [exercise, setExercise] = useState<(typeof EXERCISES)[number]>('Squat');
  const [weightKg, setWeightKg] = useState(60);
  const [reps, setReps] = useState(5);

  if (authLoading) return null;
  if (!user) return <SignInCard title="Log your lifts" />;

  return (
    <AppShell nav={NAV}>
      <PageHeader title="Log" />
      <form
        className="mb-6 grid grid-cols-2 gap-3 rounded-xl border border-border p-4 sm:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          void add.create({
            ownerId: user.id,
            day: new Date().toISOString().slice(0, 10),
            exercise,
            sets: 1,
            reps,
            weightKg,
          });
        }}
      >
        <div className="col-span-2 space-y-2">
          <Label htmlFor="exercise">Exercise</Label>
          <select
            id="exercise"
            className="h-10 w-full rounded-md border border-border bg-background px-3"
            value={exercise}
            onChange={(event) => setExercise(event.target.value as (typeof EXERCISES)[number])}
          >
            {EXERCISES.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="weight">Kg</Label>
          <Input
            id="weight"
            type="number"
            step="2.5"
            value={weightKg}
            onChange={(event) => setWeightKg(Number(event.target.value))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="reps">Reps</Label>
          <Input
            id="reps"
            type="number"
            value={reps}
            onChange={(event) => setReps(Number(event.target.value))}
          />
        </div>
        <Button type="submit" className="col-span-2 sm:col-span-4" disabled={add.pending}>
          {add.pending ? 'Saving' : 'Add set'}
        </Button>
      </form>
      {loading ? (
        <LoadingList rows={4} />
      ) : records.length === 0 ? (
        <EmptyState icon={Dumbbell} title="No workouts yet" />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {records.map((workout) => (
            <li key={workout.id}>
              <ListItem
                title={workout.exercise}
                subtitle={
                  workout.weightKg
                    ? workout.sets + ' x ' + workout.reps + ' at ' + workout.weightKg + ' kg'
                    : (workout.minutes ?? 0) + ' min'
                }
                meta={workout.day}
              />
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
