import { useState } from 'react';
import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { NAV } from '../nav';

export default function NewCard() {
  const { user, loading } = useAuth();
  const columns = useRecords('columns', { sort: 'order', limit: 20 });
  const create = useMutation('cards');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [added, setAdded] = useState(false);

  if (loading) return null;
  if (!user) return <SignInCard />;
  const first = columns.records[0];

  return (
    <AppShell nav={NAV}>
      <div className="mx-auto max-w-md">
        <PageHeader title="New card" />
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!first) return;
            await create.create({
              title,
              notes,
              columnId: first.id,
              rank: Date.now(),
              authorId: user.id,
              priority: 'Normal',
            });
            setTitle('');
            setNotes('');
            setAdded(true);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="card-title">Title</Label>
            <Input
              id="card-title"
              required
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="card-notes">Notes</Label>
            <Textarea
              id="card-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={create.pending || !first}>
            {create.pending ? 'Adding' : 'Add card'}
          </Button>
          {added ? (
            <p role="status" className="text-sm text-muted-foreground">
              Added to {first?.name}.
            </p>
          ) : null}
        </form>
      </div>
    </AppShell>
  );
}
