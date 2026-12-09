import type { AccountProduct } from '@repo/shared';
import { Column, Entity, Index } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';

/**
 * SIGNUP-ABUSE-PLAN S4.3, S6.2: one row per welcome-credits grant. No foreign key to the user, on purpose: the row
 * outlives the account, so deleting it and signing up again doesn't bring new free credits. Only hashes are kept.
 */
@Entity('welcome_grants')
@Index('IDX_welcome_grants_ip_created', ['ipHash', 'createdAt'])
export class WelcomeGrantEntity extends AppendOnlyEntity {
  /** HMAC of the normalized email. */
  @Index('IDX_welcome_grants_email')
  @Column()
  emailHash!: string;

  /** The signup network's hash (`users.signupIpHash`); null for local or unknown addresses. */
  @Column({ type: 'text', nullable: true })
  ipHash!: string | null;

  /** ORNGBOT-AUTH-PLAN BS0.6: whose welcome credits: each product's once per inbox. */
  @Column({ type: 'text', default: 'pages' })
  product!: AccountProduct;
}
