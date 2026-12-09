import { useAuth, useRecords } from '@orngpages/site-kit';
import { MessageCircle } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import InboxList from '../components/app/Inbox';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { NAV } from '../nav';

export default function Inbox() {
  const { user, loading: authLoading } = useAuth();
  const threads = useRecords('threads', { limit: 100 });
  const listings = useRecords('listings', { limit: 100 });
  const notes = useRecords('notes', { sort: '-sentAt', limit: 100 });

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  return (
    <AppShell nav={NAV}>
      <PageHeader title="Inbox" />
      <InboxList
        loading={threads.loading}
        entries={threads.records.map((thread) => {
          const listing = listings.records.find((record) => record.id === thread.listingId);
          const last = notes.records.find((note) => note.threadId === thread.id);
          return {
            id: thread.id,
            to: '/inbox/' + thread.id,
            name: listing?.title ?? 'Listing',
            photo: listing?.photos?.[0],
            preview: last?.body,
            time: last ? new Date(last.sentAt).toLocaleDateString() : undefined,
            unread: Boolean(last && last.fromId !== user.id),
          };
        })}
        empty={<EmptyState icon={MessageCircle} title="No conversations yet" />}
      />
    </AppShell>
  );
}
