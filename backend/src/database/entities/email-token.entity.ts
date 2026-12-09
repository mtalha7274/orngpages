import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { UserEntity } from './user.entity';

export type TokenType = 'VERIFY_EMAIL' | 'RESET_PASSWORD';
export const TOKEN_TYPES: TokenType[] = ['VERIFY_EMAIL', 'RESET_PASSWORD'];

@Entity('email_tokens')
export class EmailTokenEntity extends AppendOnlyEntity {
  @Index()
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column({ type: 'enum', enum: TOKEN_TYPES })
  type!: TokenType;

  @Index({ unique: true })
  @Column()
  tokenHash!: string;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt!: Date | null;
}
