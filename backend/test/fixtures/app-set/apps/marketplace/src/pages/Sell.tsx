import { useState } from 'react';
import { useAuth, useMutation, useUpload } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { NAV } from '../nav';

export default function Sell() {
  const { user, loading } = useAuth();
  const create = useMutation('listings');
  const { upload } = useUpload();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pounds, setPounds] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [listed, setListed] = useState(false);

  if (loading) return null;
  if (!user) return <SignInCard title="Sell something" />;

  return (
    <AppShell nav={NAV}>
      <div className="mx-auto max-w-md">
        <PageHeader title="Sell" />
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            await create.create({
              sellerId: user.id,
              title,
              description,
              price: Math.round(Number(pounds) * 100),
              photos: photo ? [photo] : [],
              sold: false,
            });
            setListed(true);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="title">What is it?</Label>
            <Input
              id="title"
              required
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="price">Price</Label>
            <Input
              id="price"
              inputMode="decimal"
              required
              value={pounds}
              onChange={(event) => setPounds(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="description">Details</Label>
            <Textarea
              id="description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="photo">Photo</Label>
            <Input
              id="photo"
              type="file"
              accept="image/*"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (file) setPhoto((await upload(file)).url);
              }}
            />
          </div>
          <Button type="submit" className="w-full" disabled={create.pending}>
            {create.pending ? 'Listing' : 'List it'}
          </Button>
          {listed ? (
            <p role="status" className="text-sm text-muted-foreground">
              Listed. Buyers can message you now.
            </p>
          ) : null}
        </form>
      </div>
    </AppShell>
  );
}
