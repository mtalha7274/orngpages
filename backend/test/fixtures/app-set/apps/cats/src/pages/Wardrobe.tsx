import { useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DataTable from '../components/app/DataTable';
import PageHeader from '../components/app/PageHeader';
import { NAV, average } from '../nav';

export default function Wardrobe() {
  const outfits = useRecords('outfits', { sort: '-wornOn', limit: 100 });
  const verdicts = useRecords('verdicts', { limit: 100 });
  const rows = outfits.records.map((outfit) => ({
    ...outfit,
    score: average(
      verdicts.records
        .filter((verdict) => verdict.outfitId === outfit.id)
        .map((verdict) => verdict.paws),
    ),
  }));
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Wardrobe" description="Every outfit, as the cats see it." />
      <DataTable
        caption="Outfits"
        rows={rows}
        loading={outfits.loading}
        getKey={(row) => row.id}
        columns={[
          {
            key: 'title',
            label: 'Outfit',
            wide: true,
            render: (row) => row.title,
            sortValue: (row) => row.title,
          },
          {
            key: 'wornOn',
            label: 'Worn',
            render: (row) => row.wornOn,
            sortValue: (row) => row.wornOn,
          },
          {
            key: 'score',
            label: 'Paws',
            align: 'right',
            render: (row) => (row.score === null ? 'Unrated' : row.score),
            sortValue: (row) => row.score,
          },
        ]}
      />
    </AppShell>
  );
}
