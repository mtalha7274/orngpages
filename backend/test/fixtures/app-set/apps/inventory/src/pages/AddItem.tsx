import { useState } from 'react';
import { useMutation } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { NAV } from '../nav';

export default function AddItem() {
  const create = useMutation('items');
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState(0);
  const [added, setAdded] = useState('');

  return (
    <AppShell nav={NAV}>
      <div className="mx-auto max-w-md">
        <PageHeader title="Add item" />
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            await create.create({ sku, name, quantity, reorderAt: 5 });
            setAdded(name);
            setSku('');
            setName('');
            setQuantity(0);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="sku">SKU</Label>
            <Input id="sku" required value={sku} onChange={(event) => setSku(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="item-name">Name</Label>
            <Input
              id="item-name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="quantity">Quantity</Label>
            <Input
              id="quantity"
              type="number"
              min={0}
              value={quantity}
              onChange={(event) => setQuantity(Number(event.target.value))}
            />
          </div>
          <Button type="submit" className="w-full" disabled={create.pending}>
            {create.pending ? 'Adding' : 'Add item'}
          </Button>
          {added ? (
            <p role="status" className="text-sm text-muted-foreground">
              Added {added}.
            </p>
          ) : null}
        </form>
      </div>
    </AppShell>
  );
}
