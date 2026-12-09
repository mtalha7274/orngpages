import { BeforeInsert, Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';
import type { AccountProduct } from '@repo/shared';
import { uuidv7 } from 'uuidv7';

/** ANALYTICS-SEO-PLAN AS8.2: a sign-in provider linked to an account (Google only, for now). */
@Entity('user_identities')
// ORNGBOT-AUTH-PLAN BS0.1: one account per product for a Google account (migration 070).
@Index('UQ_user_identities_provider_subject_product', ['provider', 'subject', 'product'], {
  unique: true,
})
export class UserIdentityEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  userId!: string;

  /** The product of the account it signs in to (the same as that account's `users.product`). */
  @Column({ type: 'text', default: 'pages' })
  product!: AccountProduct;

  @Column('text')
  provider!: 'google';

  /** The provider's stable account id (Google's `sub`). */
  @Column('text')
  subject!: string;

  /** The provider's email when it was last used (it may change there; ours stays). */
  @Column('text')
  email!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastUsedAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
