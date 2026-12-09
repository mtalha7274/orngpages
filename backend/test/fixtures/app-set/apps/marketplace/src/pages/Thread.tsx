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

export default function Thread() {
  const { threadId } = useRouteParams();
  const { user, loading: authLoading } = useAuth();
  const threads = useRecords('threads', { limit: 100 });
  const listings = useRecords('listings', { limit: 100 });
  const notes = useLiveQuery('notes', { where: { threadId }, sort: 'sentAt', limit: 100 });
  const send = useMutation('notes');

  if (authLoading) return null;
  if (!user) return <SignInCard />;
  const thread = threads.records.find((record) => record.id === threadId);
  const listing = listings.records.find((record) => record.id === thread?.listingId);

  return (
    <AppShell nav={NAV}>
      <ChatThread
        loading={notes.loading}
        header={
          <Link to="/inbox" className="flex items-center gap-3 text-foreground no-underline">
            <ArrowLeft className="size-5 text-muted-foreground" aria-hidden="true" />
            <span className="font-semibold">{listing?.title ?? 'Conversation'}</span>
          </Link>
        }
        messages={notes.records.map((note) => ({
          id: note.id,
          body: note.body,
          mine: note.fromId === user.id,
        }))}
        onSend={(text) =>
          send.create({ threadId, fromId: user.id, body: text, sentAt: new Date().toISOString() })
        }
        empty="Ask the seller a question."
      />
    </AppShell>
  );
}
