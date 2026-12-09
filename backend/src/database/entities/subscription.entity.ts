import type { SubscriptionSource } from '@repo/shared/admin';
import type { BillingInterval, BillingProduct, PlanId } from '@repo/shared/plans';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { UserEntity } from './user.entity';

/** ORNGBOT-PRICING-PLAN BP2.1: one subscription per account and product (`pages`: OrngPages, `bot`: OrngBot). Read it
 * with the product, always (`billing/subscriptions.ts`); a query on `userId` alone could pick the other product's. */
@Entity('subscriptions')
@Index('UQ_subscriptions_user_product', ['userId', 'product'], { unique: true })
export class SubscriptionEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column({ type: 'text', default: 'pages' })
  product!: BillingProduct;

  /** The Paddle subscription id (`sub_…`). Null on a `manual` plan (no payment). */
  @Index({ unique: true })
  @Column({ type: 'text', nullable: true })
  providerSubscriptionId!: string | null;

  /** The Paddle price (`pri_…`) it's billed on. */
  @Column({ type: 'text', nullable: true })
  providerVariantId!: string | null;

  /** ADMIN-PLAN A3.4: `manual` is a free plan our team gave (influencers, partners). Webhooks never touch it. Both
   * kinds get their monthly credits from the billing worker's sweep on yearly plans and manual ones (Z6.1). */
  @Column({ type: 'text', default: 'paid' })
  source!: SubscriptionSource;

  /** Manual plans only: when it ends (null: never). */
  @Column({ type: 'timestamptz', nullable: true })
  endsAt!: Date | null;

  /** Mapped from Paddle (PRICING-UPDATED-PLAN §2): active, trialing, past_due, unpaid, canceled. */
  @Column()
  status!: string;

  @Column({ type: 'timestamptz' })
  currentPeriodEnd!: Date;

  @Column({ type: 'boolean', default: false })
  cancelAtPeriodEnd!: boolean;

  /** Set when `status` first becomes `past_due`, cleared once it recovers — `EntitlementService` computes
   * `graceEndsAt` as this plus 7 days (B13.4.1) rather than storing the deadline itself. */
  @Column({ type: 'timestamptz', nullable: true })
  pastDueSince!: Date | null;

  /** Set once the "goes offline in 3 days" reminder (B13.4.5) has been sent for the *current*
   * `cancelAtPeriodEnd` episode; cleared on resume so a later re-cancellation reminds again. */
  @Column({ type: 'timestamptz', nullable: true })
  endingSoonNotifiedAt!: Date | null;
  /** PRICING-PLAN P1.4: from the variant (see `plan-catalog.ts`). `custom` is set up by hand (P1.5). An OrngBot row
   * holds a `BotPlanId`; read it through `botPlanOf` (`billing/subscriptions.ts`). */
  @Column({ type: 'text', default: 'starter' })
  plan!: PlanId;

  @Column({ type: 'text', default: 'month' })
  interval!: BillingInterval;

  /** Custom plan only: agreed per customer. */
  @Column({ type: 'int', nullable: true })
  customLiveSites!: number | null;

  @Column({ type: 'int', nullable: true })
  customMonthlyCredits!: number | null;

  /** A Custom OrngBot plan's bots (BP2.1). */
  @Column({ type: 'int', nullable: true })
  customBots!: number | null;

  /** USAGE-PRICING-PLAN UP0.7: bought before 2026-10-22, so it keeps its price and its old monthly credits
   * (`LEGACY_MONTHLY_CREDITS`). Cleared when the subscription moves to a current variant (a plan change). */
  @Column({ type: 'boolean', default: false })
  legacyPricing!: boolean;

  /** Z6.4: a downgrade the owner asked for, applied when the current period ends (until then the current plan's
   * sites and credits stay). */
  @Column({ type: 'text', nullable: true })
  pendingPlan!: PlanId | null;

  @Column({ type: 'text', nullable: true })
  pendingInterval!: BillingInterval | null;

  /** The sites the owner chose to keep live after that downgrade; the others go offline when it applies. */
  @Column({ type: 'jsonb', nullable: true })
  pendingKeepProjectIds!: string[] | null;

  /** ORNGBOT-PRICING-PLAN BP0.8: an OrngBot downgrade's bots the owner chose to keep on; the others pause when it
   * applies. */
  @Column({ type: 'jsonb', nullable: true })
  pendingKeepBotIds!: string[] | null;

  /** Z6.1: when the next monthly credit grant is due. Monthly plans get theirs with each payment; yearly and free
   * plans from the daily sweep. */
  @Column({ type: 'timestamptz', nullable: true })
  nextGrantAt!: Date | null;
}
