import { useRecords } from '@orngpages/site-kit';
import { ChefHat } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import PageHeader from '../components/app/PageHeader';
import PhotoCard from '../components/app/PhotoCard';
import SearchList from '../components/app/SearchList';
import { NAV } from '../nav';

const TAGS = ['Quick', 'Vegetarian', 'Baking', 'Soup'] as const;

export default function Home() {
  const { records, loading } = useRecords('recipes', { sort: 'title', limit: 100 });
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Recipes" description={records.length + ' family recipes'} />
      <SearchList
        layout="grid"
        items={records}
        loading={loading}
        getKey={(recipe) => recipe.id}
        searchText={(recipe) =>
          recipe.title + ' ' + (recipe.summary ?? '') + ' ' + (recipe.tags ?? []).join(' ')
        }
        filters={TAGS.map((tag) => ({
          id: tag,
          label: tag,
          test: (recipe) => (recipe.tags ?? []).includes(tag),
        }))}
        placeholder="Search recipes"
        renderItem={(recipe) => (
          <PhotoCard
            src={recipe.photo ?? ''}
            alt={recipe.title}
            title={recipe.title}
            subtitle={recipe.minutes ? recipe.minutes + ' min' : undefined}
            to={'/recipes/' + recipe.slug}
          />
        )}
        empty={<EmptyState icon={ChefHat} title="No recipes yet" />}
      />
    </AppShell>
  );
}
