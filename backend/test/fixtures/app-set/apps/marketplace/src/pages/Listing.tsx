import { useState } from 'react';
import { Price, useAuth, useMutation, useRecords, useRouteParams } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DetailView from '../components/app/DetailView';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Listing() {
  const { id } = useRouteParams();
  const { user } = useAuth();
  const listings = useRecords('listings', { limit: 100 });
  const threads = useRecords('threads', { where: { listingId: id }, limit: 10 });
  const startThread = useMutation('threads');
  const [opened, setOpened] = useState<string | null>(null);
  const listing = listings.records.find((record) => record.id === id);
  const existing = threads.records.find((thread) => thread.buyerId === user?.id);
  const threadId = opened ?? existing?.id ?? null;

  return (
    <AppShell nav={NAV}>
      <DetailView
        back={{ to: '/', label: 'Browse' }}
        loading={listings.loading}
        title={listing?.title ?? 'Listing'}
        subtitle={listing ? <Price value={listing.price} /> : null}
        photo={listing?.photos?.[0]}
        photoAlt={listing?.title}
        facts={[{ label: 'Condition', value: listing?.condition ?? 'Not given' }]}
        actions={
          threadId ? (
            <Button asChild>
              <a href={'/inbox/' + threadId}>Open conversation</a>
            </Button>
          ) : listing && user && listing.sellerId !== user.id ? (
            <Button
              disabled={startThread.pending}
              onClick={async () => {
                const thread = await startThread.create({
                  listingId: listing.id,
                  buyerId: user.id,
                  sellerId: listing.sellerId,
                });
                setOpened(thread.id);
              }}
            >
              Message seller
            </Button>
          ) : null
        }
      >
        <p className="whitespace-pre-line">{listing?.description}</p>
      </DetailView>
    </AppShell>
  );
}
