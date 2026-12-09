import { useState } from 'react';
import { useAuth, useMutation } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { NAV } from '../nav';

export default function NewHabit() {
  const { user, loading } = useAuth();
  const create = useMutation('habits');
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [timesPerWeek, setTimesPerWeek] = useState(7);
  const [saved, setSaved] = useState(false);

  if (loading) return null;
  if (!user) return <SignInCard />;

  return (
    <AppShell nav={NAV}>
      <div className="mx-auto max-w-md">
        <PageHeader title="New habit" />
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            await create.create({ ownerId: user.id, name, emoji, timesPerWeek, archived: false });
            setName('');
            setEmoji('');
            setSaved(true);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="habit-name">Habit</Label>
            <Input
              id="habit-name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="habit-emoji">Emoji</Label>
            <Input
              id="habit-emoji"
              maxLength={8}
              value={emoji}
              onChange={(event) => setEmoji(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="habit-times">Times a week</Label>
            <Input
              id="habit-times"
              type="number"
              min={1}
              max={7}
              value={timesPerWeek}
              onChange={(event) => setTimesPerWeek(Number(event.target.value))}
            />
          </div>
          <Button type="submit" className="w-full" disabled={create.pending}>
            {create.pending ? 'Saving' : 'Add habit'}
          </Button>
          {saved ? (
            <p role="status" className="text-sm text-muted-foreground">
              Added. Tick it off on Today.
            </p>
          ) : null}
        </form>
      </div>
    </AppShell>
  );
}
