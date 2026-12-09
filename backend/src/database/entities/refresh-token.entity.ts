import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { UserEntity } from './user.entity';

/** Rotating refresh tokens. Reuse of a revoked token revokes the whole family (B3.1.5). */
@Entity('refresh_tokens')
@Index(['userId'])
@Index(['familyId'])
export class RefreshTokenEntity extends AppendOnlyEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('uuid')
  familyId!: string;

  @Index({ unique: true })
  @Column()
  tokenHash!: string;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;

  @Column('uuid', { nullable: true })
  replacedById!: string | null;

  @Column({ type: 'text', nullable: true })
  userAgent!: string | null;

  @Column({ type: 'text', nullable: true })
  ip!: string | null;

  /** ADMIN-PLAN A4.1: the `admin_actions` row that opened this "Open as user" session; null for the owner's own. */
  @Column('uuid', { nullable: true })
  impersonationId!: string | null;
}
