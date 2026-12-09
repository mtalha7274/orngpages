import {
  Link,
  useAuth,
  useLiveQuery,
  useMutation,
  useRecords,
  useRouteParams,
} from '@orngpages/site-kit';
import { ArrowLeft } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import ChatThread from '../components/app/ChatThread';
import SignInCard from '../components/app/SignInCard';
import { NAV } from '../nav';

export default function Chat() {
  const { matchId } = useRouteParams();
  const { user, loading: authLoading } = useAuth();
  const matches = useRecords('matches', { limit: 100 });
  const profiles = useRecords('profiles', { limit: 100 });
  const messages = useLiveQuery('messages', { where: { matchId }, sort: 'sentAt', limit: 100 });
  const send = useMutation('messages');

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  const match = matches.records.find((row) => row.id === matchId);
  const otherId = match ? (match.aId === user.id ? match.bId : match.aId) : null;
  const person = profiles.records.find((profile) => profile.ownerId === otherId);

  return (
    <AppShell nav={NAV}>
      <ChatThread
        loading={messages.loading}
        header={
          <Link to="/matches" className="flex items-center gap-3 text-foreground no-underline">
            <ArrowLeft className="size-5 text-muted-foreground" aria-hidden="true" />
            <span className="font-semibold">{person?.name ?? 'Chat'}</span>
          </Link>
        }
        messages={messages.records.map((message) => ({
          id: message.id,
          body: message.text,
          mine: message.senderId === user.id,
          meta: new Date(message.sentAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        }))}
        onSend={(text) =>
          send.create({ matchId, senderId: user.id, text, sentAt: new Date().toISOString() })
        }
        empty="It's a match. Say hello."
      />
    </AppShell>
  );
}
