import { useAuth, useRecords } from '@orngpages/site-kit';
import { MessageCircle } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import Inbox from '../components/app/Inbox';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { NAV } from '../nav';

export default function Matches() {
  const { user, loading: authLoading } = useAuth();
  const matches = useRecords('matches', { limit: 100 });
  const profiles = useRecords('profiles', { limit: 100 });
  const messages = useRecords('messages', { sort: '-sentAt', limit: 100 });

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  const entries = matches.records.map((match) => {
    const otherId = match.aId === user.id ? match.bId : match.aId;
    const person = profiles.records.find((profile) => profile.ownerId === otherId);
    const last = messages.records.find((message) => message.matchId === match.id);
    return {
      id: match.id,
      to: '/chat/' + match.id,
      name: person?.name ?? 'Someone',
      photo: person?.photos?.[0],
      preview: last?.text ?? 'Say hello',
      time: last ? new Date(last.sentAt).toLocaleDateString() : undefined,
      unread: Boolean(last && last.senderId !== user.id),
    };
  });

  return (
    <AppShell nav={NAV}>
      <PageHeader title="Matches" />
      <Inbox
        loading={matches.loading || profiles.loading}
        entries={entries}
        empty={
          <EmptyState icon={MessageCircle} title="No matches yet" description="Keep swiping." />
        }
      />
    </AppShell>
  );
}
