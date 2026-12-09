import type { AppCollectionSummary, OwnerRecord } from '@repo/shared/app';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { RecordSheet } from './RecordSheet';

/** The store's orders as Cloud, Database shows them (PROTOTYPE-QUALITY-PLAN PQ7.3). */
const orders: AppCollectionSummary = {
  name: 'orders',
  kind: 'user-data',
  label: 'Orders',
  titleField: 'number',
  fields: {
    number: { type: 'integer', label: 'Order', readOnly: 'always' },
    customerName: { type: 'text', label: 'Customer', required: true, readOnly: 'after-create' },
    product: {
      type: 'relation',
      label: 'Product',
      to: 'products',
      required: true,
      hidden: true,
      createOnly: true,
    },
    total: { type: 'money', label: 'Total', readOnly: 'always' },
    status: {
      type: 'select',
      label: 'Status',
      options: ['New', 'Ready', 'Completed', 'Cancelled'],
    },
  },
  pagePath: null,
  count: 1,
  samples: 0,
  removable: false,
};

const order: OwnerRecord = {
  id: 'o1',
  position: 0,
  sample: false,
  createdAt: '2026-10-23T10:00:00.000Z',
  updatedAt: '2026-10-23T10:00:00.000Z',
  number: 1001,
  customerName: 'Ayesha',
  total: 900_000,
  status: 'New',
};

const open = (record: OwnerRecord | null) =>
  renderWithProviders(
    <RecordSheet
      projectId="p1"
      table={orders}
      tables={[orders]}
      record={record}
      currency="PKR"
      open
      onOpenChange={vi.fn<(open: boolean) => void>()}
    />,
  );

describe('a row with fixed fields (orders in Cloud, Database)', () => {
  it("shows a saved order's fixed fields as text, lets only the status change, and has no Remove", () => {
    open(order);
    expect(screen.getByText('1001')).toBeTruthy();
    expect(screen.getByText('Ayesha')).toBeTruthy();
    expect(screen.getByRole('combobox')).toBeTruthy();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryByText(/^Product/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('asks for the product and customer when adding, never the fields only a saved order has', () => {
    open(null);
    expect(screen.getByText(/^Product/)).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.queryByText('Order')).toBeNull();
    expect(screen.queryByText('Total')).toBeNull();
  });
});
