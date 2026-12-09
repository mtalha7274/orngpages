import { Price, useRecords } from '@orngpages/site-kit';
import { ShoppingBag } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import PageHeader from '../components/app/PageHeader';
import PhotoCard from '../components/app/PhotoCard';
import SearchList from '../components/app/SearchList';
import { NAV } from '../nav';

export default function Browse() {
  const { records, loading } = useRecords('listings', {
    where: { sold: false },
    sort: '-price',
    limit: 60,
  });
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Browse" />
      <SearchList
        layout="grid"
        items={records}
        loading={loading}
        getKey={(listing) => listing.id}
        searchText={(listing) => listing.title + ' ' + (listing.description ?? '')}
        filters={[{ id: 'under20', label: 'Under 20', test: (listing) => listing.price < 2000 }]}
        renderItem={(listing) => (
          <PhotoCard
            src={listing.photos?.[0] ?? ''}
            alt={listing.title}
            title={listing.title}
            subtitle={<Price value={listing.price} />}
            badge={listing.condition}
            to={'/listings/' + listing.id}
          />
        )}
        empty={<EmptyState icon={ShoppingBag} title="Nothing for sale yet" />}
      />
    </AppShell>
  );
}
