import { useAuth, useLiveQuery, useMutation, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import ChatThread from '../components/app/ChatThread';
import SignInCard from '../components/app/SignInCard';
import { NAV } from '../nav';

export default function Room() {
  const { user } = useAuth();
  const posts = useLiveQuery('posts', { sort: 'postedAt', limit: 100 });
  const handles = useRecords('handles', { limit: 100 });
  const send = useMutation('posts');
  const mine = handles.records.find((handle) => handle.ownerId === user?.id);

  return (
    <AppShell nav={NAV}>
      <ChatThread
        loading={posts.loading}
        header={<span className="font-semibold">Allotment chat</span>}
        messages={posts.records.map((post) => ({
          id: post.id,
          body: post.body,
          mine: post.authorId === user?.id,
          meta:
            post.authorName +
            ' · ' +
            new Date(post.postedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }))}
        onSend={(text) =>
          user
            ? send.create({
                authorId: user.id,
                authorName: mine?.handle ?? user.email.split('@')[0] ?? 'Member',
                body: text,
                postedAt: new Date().toISOString(),
              })
            : undefined
        }
        empty="No posts yet. Say hello."
      />
      {user ? null : (
        <SignInCard title="Join the chat" description="Anyone can read; sign in to post." />
      )}
    </AppShell>
  );
}
