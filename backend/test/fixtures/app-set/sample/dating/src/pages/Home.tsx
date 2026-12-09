import { useState } from 'react';
import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import { Sparkles } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import SignInCard from '../components/app/SignInCard';
import SwipeDeck, { DeckPhoto } from '../components/app/SwipeDeck';
import { NAV } from '../nav';

export default function Home() {
  const { user, loading: authLoading } = useAuth();
  const { records, loading } = useRecords('profiles', { limit: 50 });
  const likes = useRecords('likes', { limit: 100 });
  const like = useMutation('likes');
  const match = useMutation('matches');
  const [matchedName, setMatchedName] = useState<string | null>(null);

  if (authLoading) return null;
  if (!user)
    return <SignInCard title="Meet someone nice" description="Sign in to start swiping." />;

  const seen = new Set(
    likes.records.filter((row) => row.fromId === user.id).map((row) => row.toId),
  );
  const deck = records.filter((person) => person.ownerId !== user.id && !seen.has(person.ownerId));

  return (
    <AppShell nav={NAV}>
      {matchedName ? (
        <p
          role="status"
          className="mb-4 rounded-xl bg-primary/10 px-4 py-3 text-sm font-medium text-primary"
        >
          You and {matchedName} like each other.
        </p>
      ) : null}
      <SwipeDeck
        items={deck}
        loading={loading || likes.loading}
        getKey={(person) => person.id}
        onSwipe={async (person, direction) => {
          const liked = direction === 'like';
          await like.create({ fromId: user.id, toId: person.ownerId, liked });
          // A like back makes a match: the app's logic, in the screen.
          const likesBack = likes.records.some(
            (row) => row.fromId === person.ownerId && row.toId === user.id && row.liked,
          );
          if (liked && likesBack) {
            await match.create({ aId: user.id, bId: person.ownerId });
            setMatchedName(person.name);
          }
        }}
        renderCard={(person) => (
          <DeckPhoto
            src={person.photos?.[0]}
            alt={person.name}
            title={person.name + (person.age ? ', ' + person.age : '')}
            subtitle={person.city}
            tags={Array.isArray(person.interests) ? person.interests.map(String) : []}
          />
        )}
        empty={
          <EmptyState
            icon={Sparkles}
            title="You've seen everyone"
            description="Check back soon for new people."
          />
        }
      />
    </AppShell>
  );
}
