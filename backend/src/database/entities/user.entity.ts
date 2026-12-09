import type { AccountProduct, LeadAlerts } from '@repo/shared';
import { normalizeEmail } from '@repo/shared';
import { BeforeInsert, Column, Entity, Index } from 'typeorm';
import { microsColumn } from '../micros-column';
import { BaseEntity } from '../base.entity';

/**
 * Relations are declared unidirectionally, from the owning (child) side only, via `@ManyToOne` +
 * `@JoinColumn` + `onDelete`. That's enough for the FK/cascade behavior in BACKEND-PLAN §4 without
 * every parent entity needing to know its children.
 */
@Entity('users')
// SIGNUP-ABUSE-PLAN S7.1: the hourly cleanup of unverified accounts.
@Index('IDX_users_unverified_created', ['createdAt'], { where: '"emailVerifiedAt" IS NULL' })
// ORNGBOT-AUTH-PLAN BS0.1: email is unique per product (migration 070).
@Index('UQ_users_email_product', ['email', 'product'], { unique: true })
@Index('UQ_users_email_normalized_product', ['emailNormalized', 'product'], { unique: true })
@Index('UQ_users_billing_customer_product', ['billingCustomerId', 'product'], {
  unique: true,
  where: '"billingCustomerId" IS NOT NULL',
})
export class UserEntity extends BaseEntity {
  /** ORNGBOT-AUTH-PLAN BS0.1: the product this account belongs to. An OrngPages account and an OrngBot account are
   * unrelated, even with the same email; each signs in only on its own product. */
  @Column({ type: 'text', default: 'pages' })
  product!: AccountProduct;

  @Column({ type: 'citext' })
  email!: string;

  /** SIGNUP-ABUSE-PLAN S4.2: `normalizeEmail(email)` (Gmail dots and +tags folded), unique per product, so one inbox
   * is one account on each product. `email` keeps what the owner typed; mail goes there. */
  @Column({ type: 'citext' })
  emailNormalized!: string;

  @BeforeInsert()
  private normalizeEmailOnInsert(): void {
    this.emailNormalized ??= normalizeEmail(this.email);
  }

  /** S6.2: hashed signup network (IPv4 address or IPv6 /64), for the welcome-credits-per-network rule. */
  @Column({ type: 'text', nullable: true })
  signupIpHash!: string | null;

  /** Null for an account that signs in with Google only (ANALYTICS-SEO-PLAN AS8.2). */
  @Column({ type: 'text', nullable: true })
  passwordHash!: string | null;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  /** EXPERIENCE-PLAN U1.4: the landing page's description, saved at signup and handed back (then cleared) when
   * the email is verified, so the first build starts on whichever device opens the link. */
  @Column({ type: 'text', nullable: true })
  pendingPrompt!: string | null;

  /** The invitation destination survives verification on another device. */
  @Column({ type: 'text', nullable: true })
  signupReturnTo!: string | null;

  /** The Paddle customer id, saved from the first webhook after checkout. Unique per product: Paddle
   * keeps one customer per email, so a person's OrngPages and OrngBot accounts may share it (BS10). */
  @Column({ type: 'text', nullable: true })
  billingCustomerId!: string | null;

  /** PRICING-UPDATED-PLAN Z3.1: cached balance per bucket in micro-dollars (1 credit = 10,000), kept in step with
   * `credit_ledger` in the same transaction. Spent in this order: the plan's monthly credits (reset every month),
   * welcome credits, then packs (neither expires). */
  @Column(microsColumn())
  creditsSubscription!: number;

  @Column(microsColumn())
  creditsWelcome!: number;

  @Column(microsColumn())
  creditsPack!: number;

  @Column({ type: 'timestamptz', nullable: true })
  creditsRefillsAt!: Date | null;

  /** Z11: micros owed after a pack whose credits were already used was refunded or charged back. While above 0, AI
   * actions and pack purchases are blocked; the next credits granted pay it off first. The only way a balance goes
   * below 0. */
  @Column(microsColumn())
  creditsDebt!: number;

  /** OFFER-PLAN OF5.7: the part of `creditsDebt` from emails the owner's apps sent with no credits left (never more
   * than `creditsDebt`). Shown in its own words; it never flags the account. */
  @Column(microsColumn())
  creditsEmailDebt!: number;

  /** Z11: the first refund or chargeback that left a debt. Shown as a "chargeback" badge in the admin. */
  @Column({ type: 'timestamptz', nullable: true })
  chargebackAt!: Date | null;

  /** Set once the welcome credits were granted (on email verification). */
  @Column({ type: 'timestamptz', nullable: true })
  welcomeCreditsAt!: Date | null;

  /** SIGNUP-ABUSE-PLAN S1.2: the welcome credits were held back (another account from the same network got them,
   * or this inbox already had them). Cleared when our team grants them (S1.4). */
  @Column({ type: 'timestamptz', nullable: true })
  welcomeWithheldAt!: Date | null;

  /** S3.5: a later check found a problem with the signup (`flagReason`, e.g. `no_mx`). Shown in the admin. */
  @Column({ type: 'timestamptz', nullable: true })
  flaggedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  flagReason!: string | null;

  /** U8.4: SMS/WhatsApp alerts for new orders and form messages (off by default: they cost per message). */
  @Column({ type: 'jsonb', nullable: true })
  leadAlerts!: LeadAlerts | null;

  /** ADMIN-PLAN A3.3: set by our team. Blocks sign-in and every API call; the sites go offline (`SUSPENDED`). */
  @Column({ type: 'timestamptz', nullable: true })
  suspendedAt!: Date | null;

  /** ADMIN-PLAN A3.6: a daily AI cost cap our team set for this account. Null (the default): no cap, credits
   * already limit spend. */
  @Column({ type: 'numeric', precision: 10, scale: 2, nullable: true })
  aiDailyCostLimitUsd!: string | null;

  /** CLONE-IMPORT-PLAN AF1.2: the account features our team switched on for this account while they're off for
   * everyone (`ACCOUNT_FEATURES`). Who and when is in the admin audit log. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  features!: string[];

  /** Admin features (2026-12-07, migration 084): the features switched off for this account while they're on for
   * everyone. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  featuresOff!: string[];

  /** OFFER-PLAN OF7.5: the last sign-in, chat message, edit, publish or purchase (kept at most once a day,
   * `ActivityService`). A Free account's projects are deleted after 12 months without one. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastActiveAt!: Date;

  /** OF7.1: when the plan last ended (`applyLapse`); cleared when a plan starts again. Projects are deleted 90 days
   * on. */
  @Column({ type: 'timestamptz', nullable: true })
  planEndedAt!: Date | null;

  /** OF7.2: once the first deletion reminder went out, when the projects go (never sooner than the reminders
   * promised), which reminder was sent last (in days before), and why (`plan_ended` or `inactive`). Cleared by
   * activity or a new plan. */
  @Column({ type: 'timestamptz', nullable: true })
  deletionDueAt!: Date | null;

  @Column({ type: 'integer', nullable: true })
  deletionNoticeDays!: number | null;

  @Column({ type: 'text', nullable: true })
  deletionReason!: 'plan_ended' | 'inactive' | null;

  /** RE-ENGAGEMENT-PLAN RE0: the owner turned off reminders and the monthly report (an email's unsubscribe link,
   * or the Account switch, which also turns them back on). Account, security and billing emails still go. */
  @Column({ type: 'timestamptz', nullable: true })
  engagementOptOutAt!: Date | null;
}
