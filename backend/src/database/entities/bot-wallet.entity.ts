import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { microsColumn } from '../micros-column';
import { UserEntity } from './user.entity';

/**
 * ORNGBOT-PRICING-PLAN BP0.3, BP4: an account's OrngBot credits, separate from its OrngPages credits (on `users`).
 * Made on first use. Micro-dollars, like the ledger (1 credit = 10,000); every change is a `credit_ledger` row with
 * `wallet = 'bot'`, written in the same transaction (`CreditsService`).
 */
@Entity('bot_wallets')
export class BotWalletEntity {
  @PrimaryColumn('uuid')
  userId!: string;

  @OneToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  /** The OrngBot plan's monthly credits; they expire when the plan renews or ends. */
  @Column(microsColumn())
  subscription!: number;

  /** Welcome credits (BP0.15) and the switch-on credits (BP0.9). Never expire. */
  @Column(microsColumn())
  welcome!: number;

  /** Bought packs. Never expire. */
  @Column(microsColumn())
  pack!: number;

  /** What a refunded or charged-back OrngBot payment's used credits left owing (Z11, Z14). Blocks answers only. */
  @Column(microsColumn())
  debt!: number;

  @Column({ type: 'timestamptz', nullable: true })
  refillsAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  welcomeCreditsAt!: Date | null;

  /** ORNGBOT-ONBOARDING-PLAN BO0.3: an account from OrngBot Free's time answers until then; null: never on Free. */
  @Column({ type: 'timestamptz', nullable: true })
  freeUntil!: Date | null;

  /** BO0.2: setup reminders sent to an account that never had a plan (0 to 3). */
  @Column({ type: 'smallint', default: 0 })
  setupNotices!: number;

  /** BO3: the answers to the journey's first questions; null when skipped. */
  @Column({ type: 'jsonb', nullable: true })
  onboarding!: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
