import type {
  Address,
  Fulfilment,
  OrderPaymentMethod,
  OrderStatus,
  PaymentStatus,
  StoreSettings,
} from '@repo/shared/app';
import {
  BeforeInsert,
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { uuidv7 } from 'uuidv7';
import type { AppEnv } from './app-record.entity';
import { ProjectEntity } from './project.entity';

/**
 * DYNAMIC-SITES-PLAN §5.1, DY3.1: a store order. Totals are whole cents, computed by the server from records. A
 * pay-later order on a custom domain waits for the buyer's email confirmation (`confirmedAt` null, nothing reserved,
 * invisible to the owner) until `confirmExpiresAt`. `stockTakenAt` says whether cancelling must return stock.
 * App role only (RLS), through `withAppScope`.
 */
@Entity('app_orders')
@Check('app_orders_env', `"env" IN ('live', 'preview')`)
@Check('app_orders_status', `"status" IN ('NEW', 'READY', 'COMPLETED', 'CANCELLED')`)
@Check(
  'app_orders_payment_status',
  `"paymentStatus" IN ('UNPAID', 'PENDING', 'PAID', 'REFUNDED', 'EXPIRED')`,
)
@Check(
  'app_orders_payment_method',
  `"paymentMethod" IN ('CASH', 'BANK_TRANSFER', 'OWN', 'PAY_LATER', 'STRIPE')`,
)
@Check('app_orders_fulfilment', `"fulfilment" IN ('PICKUP', 'DELIVERY', 'SHIPPING')`)
@Check(
  'app_orders_money',
  `"subtotal" >= 0 AND "shippingFee" >= 0 AND "tax" >= 0 AND "total" = "subtotal" + "shippingFee" + "tax"`,
)
@Index('IDX_app_orders_number', ['projectId', 'env', 'number'], { unique: true })
@Index('IDX_app_orders_status', ['projectId', 'env', 'status', 'createdAt'])
@Index('IDX_app_orders_unconfirmed', ['confirmExpiresAt'], {
  where: '"confirmedAt" IS NULL AND "confirmExpiresAt" IS NOT NULL',
})
@Index('IDX_app_orders_reserved', ['reservedUntil'], { where: `"paymentStatus" = 'PENDING'` })
export class AppOrderEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_orders_project' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  env!: AppEnv;

  /** Per site, from #1001. */
  @Column('int')
  number!: number;

  @Column({ type: 'text', default: 'NEW' })
  status!: OrderStatus;

  @Column({ type: 'text', default: 'UNPAID' })
  paymentStatus!: PaymentStatus;

  /** STORE-RETURN-PLAN SR8: the buyer's way to pay; `PAY_LATER` is an order from before SR8. */
  @Column({ type: 'text', default: 'PAY_LATER' })
  paymentMethod!: OrderPaymentMethod;

  @Column({ type: 'timestamptz', nullable: true })
  confirmedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  confirmExpiresAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  stockTakenAt!: Date | null;

  @Column({ type: 'character', length: 3 })
  currency!: string;

  @Column('int')
  subtotal!: number;

  @Column({ type: 'int', default: 0 })
  shippingFee!: number;

  @Column({ type: 'int', default: 0 })
  tax!: number;

  @Column({ type: 'text', default: 'none' })
  taxMode!: StoreSettings['tax']['mode'];

  @Column('int')
  total!: number;

  @Column({ type: 'text' })
  fulfilment!: Fulfilment;

  @Column({ type: 'text' })
  customerName!: string;

  @Column({ type: 'citext' })
  customerEmail!: string;

  @Column({ type: 'text', nullable: true })
  customerPhone!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  address!: Address | null;

  @Column({ type: 'text', nullable: true })
  note!: string | null;

  /** sha256 of the 128-bit token in the buyer's links (order page, confirmation). */
  @Column({ type: 'text' })
  accessTokenHash!: string;

  @Column('uuid', { nullable: true })
  contactId!: string | null;

  @Column({ type: 'text', nullable: true })
  stripeSessionId!: string | null;

  @Column({ type: 'text', nullable: true })
  stripePaymentIntentId!: string | null;

  /** DY4.5: a card order's stock is held until then; the sweep releases it if Stripe never says it was paid. */
  @Column({ type: 'timestamptz', nullable: true })
  reservedUntil!: Date | null;

  /** DY4.6: false when paid with a Stripe test key (no real money moved). */
  @Column({ type: 'boolean', nullable: true })
  paymentLivemode!: boolean | null;

  /** `sold_out` (couldn't be filled on confirmation), `expired`, or the owner's message. */
  @Column({ type: 'text', nullable: true })
  cancelReason!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  readyAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}

/** DY3.1: an order line, copied from the product and variant at order time. */
@Entity('app_order_lines')
@Check('app_order_lines_env', `"env" IN ('live', 'preview')`)
@Check(
  'app_order_lines_amounts',
  `"quantity" > 0 AND "unitPrice" >= 0 AND "lineTotal" = "unitPrice" * "quantity"`,
)
@Index('IDX_app_order_lines_order', ['orderId'])
export class AppOrderLineEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  orderId!: string;

  @ManyToOne(() => AppOrderEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'orderId', foreignKeyConstraintName: 'FK_app_order_lines_order' })
  order!: AppOrderEntity;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_order_lines_project' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  env!: AppEnv;

  @Column('uuid')
  productId!: string;

  @Column('uuid', { nullable: true })
  variantId!: string | null;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text', default: '' })
  optionsLabel!: string;

  @Column('int')
  unitPrice!: number;

  @Column('int')
  quantity!: number;

  @Column('int')
  lineTotal!: number;

  @Column({ type: 'int', default: 0 })
  position!: number;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}

/** DY3.1: the next order number per site and env (#1001…), taken with one atomic update. */
@Entity('app_order_counters')
@Check('app_order_counters_env', `"env" IN ('live', 'preview')`)
export class AppOrderCounterEntity {
  @PrimaryColumn('uuid')
  projectId!: string;

  @PrimaryColumn({ type: 'text' })
  env!: AppEnv;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_order_counters_project' })
  project!: ProjectEntity;

  @Column({ type: 'int', default: 1001 })
  next!: number;
}
