import { useState } from 'react';
import { Price, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DataTable from '../components/app/DataTable';
import PageHeader from '../components/app/PageHeader';
import StatTiles from '../components/app/StatTiles';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Stock() {
  const { records, loading } = useRecords('items', { sort: 'name', limit: 100 });
  const [lowOnly, setLowOnly] = useState(false);
  const low = records.filter((item) => item.quantity <= (item.reorderAt ?? 5));
  const value = records.reduce((sum, item) => sum + item.quantity * (item.unitCost ?? 0), 0);
  const rows = lowOnly ? low : records;

  return (
    <AppShell nav={NAV}>
      <PageHeader
        title="Stock"
        actions={
          <Button variant={lowOnly ? 'default' : 'outline'} onClick={() => setLowOnly(!lowOnly)}>
            {lowOnly ? 'Show all' : 'Low stock'}
          </Button>
        }
      />
      <div className="space-y-6">
        <StatTiles
          loading={loading}
          stats={[
            { label: 'Items', value: records.length },
            {
              label: 'Low stock',
              value: low.length,
              change: low.length > 0 ? { text: 'Reorder soon', up: false, good: false } : undefined,
            },
            { label: 'Stock value', value: <Price value={value} /> },
          ]}
        />
        <DataTable
          caption="Items"
          rows={rows}
          loading={loading}
          getKey={(item) => item.id}
          rowTo={(item) => '/items/' + item.id}
          columns={[
            { key: 'sku', label: 'SKU', render: (item) => item.sku, sortValue: (item) => item.sku },
            {
              key: 'name',
              label: 'Item',
              wide: true,
              render: (item) => item.name,
              sortValue: (item) => item.name,
            },
            { key: 'location', label: 'Shelf', render: (item) => item.location },
            {
              key: 'quantity',
              label: 'Qty',
              align: 'right',
              render: (item) => item.quantity,
              sortValue: (item) => item.quantity,
            },
          ]}
        />
      </div>
    </AppShell>
  );
}
