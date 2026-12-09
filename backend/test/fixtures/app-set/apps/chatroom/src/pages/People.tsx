import { useRecords } from '@orngpages/site-kit';
import { Users } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import ListItem from '../components/app/ListItem';
import PageHeader from '../components/app/PageHeader';
import SearchList from '../components/app/SearchList';
import { NAV } from '../nav';

export default function People() {
  const { records, loading } = useRecords('handles', { sort: 'handle', limit: 100 });
  return (
    <AppShell nav={NAV}>
      <PageHeader title="People" />
      <SearchList
        items={records}
        loading={loading}
        getKey={(handle) => handle.id}
        searchText={(handle) => handle.handle + ' ' + (handle.plot ?? '')}
        renderItem={(handle) => (
          <ListItem
            title={handle.handle}
            subtitle={handle.plot ? 'Plot ' + handle.plot : undefined}
          />
        )}
        empty={<EmptyState icon={Users} title="No one yet" />}
      />
    </AppShell>
  );
}
