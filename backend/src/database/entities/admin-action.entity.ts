import { Column, Entity, Index } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';

/**
 * ADMIN-PLAN A1.3: every admin write, "Open as user" session and read of an owner's leads or chats, append-only.
 * The login is shared by the team, so `reason` is where the person names themselves.
 */
@Entity('admin_actions')
@Index('IDX_admin_actions_created', ['createdAt'])
@Index('IDX_admin_actions_target', ['targetId'])
export class AdminActionEntity extends AppendOnlyEntity {
  /** Dotted verb, e.g. `credits.adjust`, `project.takedown`, `impersonation.start`. */
  @Column('text')
  action!: string;

  /** `user`, `project`, `subscription`, `session` or `admin`. */
  @Column('text')
  targetType!: string;

  @Column({ type: 'text', nullable: true })
  targetId!: string | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  before!: unknown;

  @Column({ type: 'jsonb', nullable: true })
  after!: unknown;

  @Column({ type: 'text', nullable: true })
  ip!: string | null;
}
