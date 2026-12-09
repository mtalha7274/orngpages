import { useState } from 'react';
import { useAuth, useMutation, useRecords, useRouteParams } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DetailView from '../components/app/DetailView';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NAV } from '../nav';

export default function Item() {
  const { id } = useRouteParams();
  const { user } = useAuth();
  const items = useRecords('items', { limit: 100 });
  const history = useRecords('movements', { where: { itemId: id }, sort: '-at', limit: 20 });
  const updateItem = useMutation('items');
  const log = useMutation('movements');
  const [change, setChange] = useState(0);
  const item = items.records.find((record) => record.id === id);

  return (
    <AppShell nav={NAV}>
      <DetailView
        back={{ to: '/', label: 'Stock' }}
        loading={items.loading}
        title={item?.name ?? 'Item'}
        subtitle={item?.sku}
        facts={[
          { label: 'On hand', value: item?.quantity ?? 0 },
          { label: 'Reorder at', value: item?.reorderAt ?? 5 },
          { label: 'Shelf', value: item?.location ?? '' },
        ]}
        actions={
          <form
            className="flex gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!item || !user || change === 0) return;
              await updateItem.update(item.id, { quantity: Math.max(0, item.quantity + change) });
              await log.create({
                itemId: item.id,
                change,
                byId: user.id,
                at: new Date().toISOString(),
              });
              setChange(0);
            }}
          >
            <Input
              type="number"
              aria-label="Change"
              className="w-24"
              value={change}
              onChange={(event) => setChange(Number(event.target.value))}
            />
            <Button type="submit" disabled={updateItem.pending || log.pending}>
              Update
            </Button>
          </form>
        }
      >
        <ul className="space-y-1 text-sm">
          {history.records.map((movement) => (
            <li key={movement.id}>
              {new Date(movement.at).toLocaleString()}: {movement.change > 0 ? '+' : ''}
              {movement.change} {movement.note ?? ''}
            </li>
          ))}
        </ul>
      </DetailView>
    </AppShell>
  );
}
