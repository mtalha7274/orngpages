import type { SignupBlockReason } from '@repo/shared';
import { SIGNUP_BLOCK_REASONS } from '@repo/shared';
import { Column, Entity, Index } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';

/** SIGNUP-ABUSE-PLAN S8.1: a refused signup or held-back welcome credits, for the admin's counts. The email's
 * domain only, never the address. Kept 90 days (S7.2). */
@Entity('signup_blocks')
@Index('IDX_signup_blocks_created', ['createdAt'])
export class SignupBlockEntity extends AppendOnlyEntity {
  @Column({ type: 'enum', enum: SIGNUP_BLOCK_REASONS })
  reason!: SignupBlockReason;

  @Column({ type: 'text', nullable: true })
  emailDomain!: string | null;

  @Column({ type: 'text', nullable: true })
  ipHash!: string | null;
}
