import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

@Entity('project_transfers')
@Index('project_transfer_pending', ['projectId'], { unique: true, where: '"closedAt" IS NULL' })
export class ProjectTransferEntity extends BaseEntity {
  @Column('uuid') projectId!: string;
  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;
  @Column('uuid') senderId!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'senderId' })
  sender!: UserEntity;
  @Column('text') recipientEmail!: string;
  @Index({ unique: true }) @Column('text') tokenHash!: string;
  @Column('timestamptz') expiresAt!: Date;
  @Column('timestamptz') lastAttemptAt!: Date;
  @Column('timestamptz', { nullable: true }) sentAt!: Date | null;
  @Column('timestamptz', { nullable: true }) closedAt!: Date | null;
  @Column('uuid', { nullable: true }) acceptedBy!: string | null;
  /** TEAMS-PLAN TM6 (§8): the sender stays on as a developer once it's accepted (hosted; the recipient may untick). */
  @Column('boolean', { default: false }) keepSender!: boolean;
}
