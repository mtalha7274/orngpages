import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { microsColumn } from '../micros-column';

/**
 * PRICING-UPDATED-PLAN Z14.2: how much of one purchase (a pack order, `order:<id>`, or a subscription invoice,
 * `invoice:<id>`) refunds have taken back so far. Refunds are read as the payment's refunded total (Paddle's
 * adjustment totals), not one by one, so a refund claws back `granted × refunded ÷ paid` minus what's recorded here: a replayed webhook takes nothing,
 * partial refunds add up, and the total never passes the grant. Every movement is also a `credit_ledger` row.
 */
@Entity('credit_clawbacks')
export class CreditClawbackEntity {
  @PrimaryColumn('text')
  purchaseRef!: string;

  @Column('uuid')
  userId!: string;

  /** What the purchase granted, in micros. */
  @Column(microsColumn())
  grantedMicros!: number;

  /** taken + debt + waived: what refunds have accounted for so far. */
  @Column(microsColumn())
  clawedMicros!: number;

  /** Taken from the purchase's credits still on the account. */
  @Column(microsColumn())
  takenMicros!: number;

  /** Already used, so owed (`refund_debt` / `chargeback_debt`). */
  @Column(microsColumn())
  debtMicros!: number;

  /** Expired unused before the refund (a past month's credits): neither taken nor owed. */
  @Column(microsColumn())
  waivedMicros!: number;

  /** The refunded and paid amounts last applied, in the order's currency's cents. */
  @Column('integer')
  refundedCents!: number;

  @Column('integer')
  totalCents!: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
