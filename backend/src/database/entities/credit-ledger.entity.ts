import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { microsColumn } from '../micros-column';
import { UserEntity } from './user.entity';

/** Z3.8: spent in this order. `subscription` resets every month; `welcome` and `pack` never expire. `debt` (Z11,
 * Z14) is what a refunded or charged-back payment's used credits left owing: its rows are negative when debt is added and
 * positive when it's paid off; `users.creditsDebt` holds the amount owed. */
export type CreditBucket = 'subscription' | 'welcome' | 'pack' | 'debt';

/** ORNGBOT-PRICING-PLAN BP0.3: OrngPages and OrngBot keep separate credits. */
export type CreditWallet = 'pages' | 'bot';
/** `hold` takes credits when a run starts; `charge` turns part of a hold into the run's real cost; `release`
 * gives back what a run held and didn't use. `overflow` (delta 0, the amount in `note` and on the run's
 * `overflowMicros`) records cost the balance couldn't cover. `expire` empties the subscription bucket before a refill.
 * `refund` takes back a refunded purchase's credits still on the account (Z14.2); what was already used becomes debt,
 * `refund_debt`, or `chargeback_debt` on an account flagged for a chargeback. `debt_payoff` moves credits onto the
 * debt. `admin_adjustment` is our team clearing a debt or changing the chargeback flag (delta 0), with the note.
 * `template` is a site template's fixed price (no run; the template's slug and the project in `note`). OFFER-PLAN
 * OF3.3: `email` pays for app emails past the plan's allowance (0.09 credits each, a day's at a time), and
 * `email_debt` is what the balance couldn't cover past the grace (OF5.7, `users.creditsEmailDebt`). ORNGBOT-PLAN
 * OB3.1: `assistant` is one chat assistant answer's real cost (no run; `bot:<botId>` in `note`). AI-KEYS-PLAN AK5.1:
 * `app_ai` is one call of AI in an owner's app or by an AI key (`ai-key:<keyId>` in `note`). */
export type CreditLedgerKind =
  | 'grant'
  | 'purchase'
  | 'hold'
  | 'charge'
  | 'release'
  | 'refund'
  | 'expire'
  | 'adjust'
  | 'overflow'
  | 'refund_debt'
  | 'chargeback_debt'
  | 'debt_payoff'
  | 'admin_adjustment'
  | 'template'
  | 'email'
  | 'email_debt'
  | 'assistant'
  | 'app_ai';

/**
 * PRICING-PLAN P1.2 / PRICING-UPDATED-PLAN Z3: every credit movement, append-only, in micro-dollars (1 credit =
 * 10,000). The balance is cached on `users` (`creditsSubscription`, `creditsWelcome`, `creditsPack`) and updated in
 * the same transaction as the row.
 */
@Entity('credit_ledger')
@Index(['userId', 'createdAt'])
@Index(['runId'])
@Index('credit_ledger_kind_payment_ref', ['kind', 'paymentRef'], {
  unique: true,
  where: '"paymentRef" IS NOT NULL',
})
export class CreditLedgerEntity extends AppendOnlyEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  /** Micro-dollars. */
  @Column(microsColumn())
  delta!: number;

  @Column('text')
  bucket!: CreditBucket;

  /** ORNGBOT-PRICING-PLAN BP0.3: whose credits moved. OrngPages' balances are on `users`, OrngBot's on `bot_wallets`. */
  @Column({ type: 'text', default: 'pages' })
  wallet!: CreditWallet;

  @Column('text')
  kind!: CreditLedgerKind;

  @Column('uuid', { nullable: true })
  runId!: string | null;

  /** A Paddle transaction id (a pack order or a subscription payment), or our own key for a monthly grant: makes
   * grants and purchases idempotent. */
  @Column('text', { nullable: true })
  paymentRef!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  /** A short reason, for support and the usage page ("monthly refill", "welcome", "pack_10"). */
  @Column('text', { nullable: true })
  note!: string | null;
}
