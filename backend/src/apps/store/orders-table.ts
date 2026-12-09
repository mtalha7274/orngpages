import type {
  AppCollectionSummary,
  AppSchema,
  Fulfilment,
  OrderPaymentMethod,
  OrderStatus,
  OwnerOrder,
  OwnerRecord,
  RecordsPage,
  WriteRecordsResponse,
} from '@repo/shared/app';
import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { AppEnv, ProjectEntity } from '../../database/entities';
import { AppDbService } from '../app-db.service';
import { storeCollections } from './store-core';
import { type ManualOrder, StoreOwnerService } from './store-owner.service';

/** The store's orders as a Database table: `/database/orders`, next to the schema's own tables. */
export const ORDERS_TABLE = 'orders';

const STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'New',
  READY: 'Ready',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};
const PAYMENT_LABELS: Record<OrderPaymentMethod, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
  OWN: 'Own method',
  PAY_LATER: 'Pay later',
  STRIPE: 'Card',
};
const FULFILMENT_LABELS: Record<Fulfilment, string> = {
  PICKUP: 'Pickup',
  DELIVERY: 'Delivery',
  SHIPPING: 'Shipping',
};

function fromLabel<T extends string>(labels: Record<T, string>, label: unknown): T | null {
  return (Object.entries(labels) as [T, string][]).find(([, text]) => text === label)?.[0] ?? null;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

interface OrderRow {
  id: string;
  number: number;
  status: OrderStatus;
  paymentStatus: string;
  paymentMethod: OrderPaymentMethod;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  total: number;
  fulfilment: Fulfilment;
  note: string | null;
  items: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Cloud → Database shows the store's orders as a table like any other (the Store page is an easier view of the same
 * data): the generic records routes read and write them through here. Adding a row records an order by hand; a row
 * changes only its status and paid; orders are cancelled, never removed.
 */
@Injectable()
export class OrdersTableService {
  constructor(
    private readonly db: AppDbService,
    private readonly store: StoreOwnerService,
  ) {}

  /** The table, when the project has a store and no table of its own by that name. */
  async summary(
    projectId: string,
    schema: AppSchema | null,
    env: AppEnv,
  ): Promise<AppCollectionSummary | null> {
    const store = storeCollections(schema);
    if (!store || schema?.collections[ORDERS_TABLE]) {
      return null;
    }
    const [row] = await this.db.withAppScope(projectId, env, (scope) =>
      scope.manager.query<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM app_orders
          WHERE "projectId" = $1 AND env = $2 AND "confirmedAt" IS NOT NULL`,
        [scope.projectId, scope.env],
      ),
    );
    return {
      name: ORDERS_TABLE,
      // Buyers make orders, in the preview (test orders) or on the live site.
      kind: 'user-data',
      label: 'Orders',
      titleField: 'number',
      fields: {
        number: { type: 'integer', label: 'Order', readOnly: 'always' },
        customerName: {
          type: 'text',
          label: 'Customer',
          required: true,
          readOnly: 'after-create',
        },
        customerEmail: { type: 'email', label: 'Email', readOnly: 'after-create' },
        customerPhone: { type: 'phone', label: 'Phone', readOnly: 'after-create' },
        product: {
          type: 'relation',
          label: 'Product',
          to: store.products.name,
          required: true,
          hidden: true,
          createOnly: true,
        },
        quantity: {
          type: 'integer',
          label: 'Quantity',
          required: true,
          hidden: true,
          createOnly: true,
        },
        items: { type: 'longText', label: 'Items', readOnly: 'always' },
        total: { type: 'money', label: 'Total', readOnly: 'always' },
        status: { type: 'select', label: 'Status', options: Object.values(STATUS_LABELS) },
        paid: { type: 'boolean', label: 'Paid' },
        payment: {
          type: 'select',
          label: 'Payment',
          options: Object.values(PAYMENT_LABELS),
          readOnly: 'after-create',
        },
        fulfilment: {
          type: 'select',
          label: 'Fulfilment',
          options: Object.values(FULFILMENT_LABELS),
          readOnly: 'after-create',
        },
        note: { type: 'longText', label: 'Note', readOnly: 'after-create' },
        placed: { type: 'datetime', label: 'Placed', readOnly: 'always' },
      },
      pagePath: null,
      count: row?.n ?? 0,
      samples: 0,
      removable: false,
    };
  }

  async list(
    projectId: string,
    query: { search?: string; limit?: number; offset?: number; env: AppEnv },
  ): Promise<RecordsPage> {
    return this.db.withAppScope(projectId, query.env, async (scope) => {
      const params: unknown[] = [scope.projectId, scope.env];
      const where = [`o."projectId" = $1`, `o.env = $2`, `o."confirmedAt" IS NOT NULL`];
      const search = query.search?.trim();
      if (search) {
        const asNumber = /^#?(\d{1,9})$/.exec(search)?.[1];
        if (asNumber) {
          params.push(Number(asNumber));
          where.push(`o.number = $${params.length}`);
        } else {
          params.push(`%${search.replaceAll(/[%_\\]/g, '\\$&')}%`);
          where.push(
            `(o."customerName" ILIKE $${params.length} OR o."customerEmail" ILIKE $${params.length})`,
          );
        }
      }
      const [count] = await scope.manager.query<{ total: number }[]>(
        `SELECT count(*)::int AS total FROM app_orders o WHERE ${where.join(' AND ')}`,
        params,
      );
      params.push(Math.max(1, Math.min(query.limit ?? 50, 200)), Math.max(0, query.offset ?? 0));
      const rows = await scope.manager.query<OrderRow[]>(
        `SELECT o.id, o.number, o.status, o."paymentStatus", o."paymentMethod", o."customerName", o."customerEmail",
                o."customerPhone", o.total, o.fulfilment, o.note, o."createdAt", o."updatedAt",
                (SELECT string_agg(l.quantity || ' x ' || l.name
                          || CASE WHEN l."optionsLabel" <> '' THEN ' (' || l."optionsLabel" || ')' ELSE '' END,
                        '; ' ORDER BY l.position)
                   FROM app_order_lines l WHERE l."orderId" = o.id) AS items
           FROM app_orders o WHERE ${where.join(' AND ')}
          ORDER BY o."createdAt" DESC, o.id DESC
          LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );
      return { records: rows.map(toRecord), total: count?.total ?? 0 };
    });
  }

  async create(
    project: ProjectEntity,
    values: Record<string, unknown>,
    env: AppEnv,
  ): Promise<WriteRecordsResponse> {
    const order = await this.store.createManual(project, manualOrder(values), env);
    return { records: [fromOrder(order)], changeSetId: '' };
  }

  async update(
    project: ProjectEntity,
    changes: { id: string; values: Record<string, unknown> }[],
    env: AppEnv,
  ): Promise<WriteRecordsResponse> {
    const records: OwnerRecord[] = [];
    for (const { id, values } of changes) {
      // eslint-disable-next-line no-await-in-loop -- a handful of rows, each through the store's own rules
      let order = await this.store.get(project, id, env);
      const status = fromLabel(STATUS_LABELS, values.status);
      if (status === 'NEW' && order.status !== 'NEW') {
        throw new UnprocessableEntityException({
          code: 'INVALID_TRANSITION',
          message: "An order can't go back to New.",
          details: { problems: [{ field: 'status', message: "An order can't go back to New" }] },
        });
      }
      if (status && status !== 'NEW' && status !== order.status) {
        // eslint-disable-next-line no-await-in-loop -- in order: the status, then paid
        order = await this.store.setStatus(project, id, { status }, env);
      }
      if (values.paid === true && order.paymentStatus === 'UNPAID') {
        // eslint-disable-next-line no-await-in-loop -- in order: the status, then paid
        order = await this.store.markPaid(project, id, env);
      }
      records.push(fromOrder(order));
    }
    return { records, changeSetId: '' };
  }
}

/** The Add row form's values as an order, or the problems to show by each field. */
function manualOrder(values: Record<string, unknown>): ManualOrder {
  const problems: { field: string; message: string }[] = [];
  const productId = text(values.product);
  const quantity = values.quantity;
  const customerName = text(values.customerName);
  const payment = fromLabel(PAYMENT_LABELS, values.payment) ?? 'CASH';
  if (!productId) problems.push({ field: 'product', message: 'Pick a product' });
  if (
    typeof quantity !== 'number' ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 999
  ) {
    problems.push({ field: 'quantity', message: 'A whole number from 1' });
  }
  if (!customerName) problems.push({ field: 'customerName', message: "Add the customer's name" });
  if (payment === 'STRIPE') {
    problems.push({ field: 'payment', message: 'Card orders come through checkout' });
  }
  if (problems.length > 0) {
    throw new UnprocessableEntityException({
      code: 'VALIDATION_FAILED',
      message: 'Check the highlighted fields.',
      details: { problems },
    });
  }
  return {
    productId,
    quantity: quantity as number,
    customerName,
    customerEmail: text(values.customerEmail) || undefined,
    customerPhone: text(values.customerPhone) || undefined,
    paymentMethod: payment as ManualOrder['paymentMethod'],
    paid: values.paid === true,
    fulfilment: fromLabel(FULFILMENT_LABELS, values.fulfilment) ?? 'PICKUP',
    note: text(values.note) || undefined,
  };
}

function toRecord(row: OrderRow): OwnerRecord {
  return {
    id: row.id,
    position: 0,
    sample: false,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
    number: row.number,
    customerName: row.customerName,
    customerEmail: row.customerEmail || null,
    customerPhone: row.customerPhone,
    items: row.items ?? '',
    total: row.total,
    status: STATUS_LABELS[row.status],
    paid: row.paymentStatus === 'PAID',
    payment: PAYMENT_LABELS[row.paymentMethod],
    fulfilment: FULFILMENT_LABELS[row.fulfilment],
    note: row.note,
    placed: new Date(row.createdAt).toISOString(),
  };
}

function fromOrder(order: OwnerOrder): OwnerRecord {
  return toRecord({
    id: order.id,
    number: order.number,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    customerPhone: order.customerPhone,
    total: order.total,
    fulfilment: order.fulfilment,
    note: order.note,
    items: order.lines
      .map(
        (line) =>
          `${line.quantity} x ${line.name}${line.optionsLabel ? ` (${line.optionsLabel})` : ''}`,
      )
      .join('; '),
    createdAt: new Date(order.createdAt),
    updatedAt: new Date(order.createdAt),
  });
}
