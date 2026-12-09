import { useAuth, useRecords } from '@orngpages/site-kit';
import { BookHeart } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import ListItem from '../components/app/ListItem';
import LoadingList from '../components/app/LoadingList';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { NAV } from '../nav';

export default function Saved() {
  const { user, loading: authLoading } = useAuth();
  const saves = useRecords('saves', { limit: 100 });
  const recipes = useRecords('recipes', { limit: 100 });

  if (authLoading) return null;
  if (!user) return <SignInCard title="Save your favourites" />;

  const saved = recipes.records.filter((recipe) =>
    saves.records.some((save) => save.recipeId === recipe.id),
  );
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Saved" />
      {saves.loading ? (
        <LoadingList rows={3} />
      ) : saved.length === 0 ? (
        <EmptyState icon={BookHeart} title="Nothing saved yet" />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {saved.map((recipe) => (
            <li key={recipe.id}>
              <ListItem
                title={recipe.title}
                subtitle={recipe.summary}
                to={'/recipes/' + recipe.slug}
              />
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
