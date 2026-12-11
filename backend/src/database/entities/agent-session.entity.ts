import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

export type SessionStatus = 'ACTIVE' | 'ARCHIVED';
export const SESSION_STATUSES: SessionStatus[] = ['ACTIVE', 'ARCHIVED'];

export type SessionTitleSource = 'AUTO' | 'OWNER';
export const SESSION_TITLE_SOURCES: SessionTitleSource[] = ['AUTO', 'OWNER'];

/** One chat ("window") in a project (AGENT-PLAN §4). Every chat edits the same site and shares project
 * memory; only its own back-and-forth, and its compaction summary, are per-chat. */
@Entity('agent_sessions')
@Index(['projectId', 'status', 'lastActivityAt'])
export class AgentSessionEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  /** TEAMS-PLAN TM1.3: the person who did it (null: the owner, or rows from before). */
  @Column('uuid', { nullable: true })
  actorUserId!: string | null;

  @Column({ type: 'text', default: 'New chat' })
  title!: string;

  @Column({ type: 'enum', enum: SESSION_TITLE_SOURCES, default: 'AUTO' })
  titleSource!: SessionTitleSource;

  @Column({ type: 'enum', enum: SESSION_STATUSES, default: 'ACTIVE' })
  status!: SessionStatus;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastActivityAt!: Date;

  /** `inputTokens` reported by the most recent model call in this chat: the ground truth compaction keys off
   * (AGENT-PLAN §7.2). */
  @Column({ type: 'int', nullable: true })
  lastContextTokens!: number | null;

  @Column('uuid', { nullable: true })
  activeCompactionId!: string | null;
}
