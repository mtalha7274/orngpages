import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** Webhook idempotency ledger: `id` is Paddle's event id (`evt_…`), the same on every retry (PRICING-UPDATED-PLAN
 * §2). Rows from before Paddle hold the event name plus a SHA-256 of the body. */
@Entity('billing_events')
export class BillingEventEntity {
  @PrimaryColumn()
  id!: string;

  @Column()
  type!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  processedAt!: Date;
}
