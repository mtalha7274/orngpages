import { useState } from 'react';
import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import ProfileView from '../components/app/ProfileView';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { NAV } from '../nav';

export default function Profile() {
  const { user, loading: authLoading, signOut } = useAuth();
  const { records, loading } = useRecords('profiles', {
    where: { ownerId: user?.id ?? '' },
    limit: 1,
  });
  const save = useMutation('profiles');
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [bio, setBio] = useState('');

  if (authLoading) return null;
  if (!user) return <SignInCard />;
  const mine = records[0];

  return (
    <AppShell nav={NAV}>
      {mine ? (
        <ProfileView
          name={mine.name}
          photo={mine.photos?.[0]}
          line={[mine.age, mine.city].filter(Boolean).join(' · ')}
          about={mine.bio}
          tags={Array.isArray(mine.interests) ? mine.interests.map(String) : []}
          actions={
            <Button variant="outline" onClick={() => void signOut()}>
              Sign out
            </Button>
          }
        />
      ) : loading ? null : (
        <div className="mx-auto max-w-md space-y-4">
          <PageHeader title="Your profile" />
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save.create({ ownerId: user.id, name, city, bio });
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="city">City</Label>
              <Input id="city" value={city} onChange={(event) => setCity(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bio">About you</Label>
              <Textarea id="bio" value={bio} onChange={(event) => setBio(event.target.value)} />
            </div>
            <Button type="submit" className="w-full" disabled={save.pending}>
              {save.pending ? 'Saving' : 'Save profile'}
            </Button>
          </form>
        </div>
      )}
    </AppShell>
  );
}
