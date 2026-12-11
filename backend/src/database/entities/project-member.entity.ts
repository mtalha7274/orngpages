import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { microsColumn } from '../micros-column';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

/** TEAMS-PLAN TM0.2: what a member is. */
export type ProjectMemberRole = 'DEVELOPER' | 'EDITOR';

/**
 * TEAMS-PLAN TM2: someone a project is shared with (hosted only; schema only in the core, as the other hosted
 * tables are: one migration history). The owner stays `projects.userId`. The switches add rights to the role (§3).
 */
@Entity('project_members')
@Index('project_member_unique', ['projectId', 'userId'], { unique: true })
export class ProjectMemberEntity extends BaseEntity {
  @Column('uuid') projectId!: string;
  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;
  @Index('IDX_project_members_user') @Column('uuid') userId!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;
  @Column('text') role!: ProjectMemberRole;
  @Column('boolean') canPublish!: boolean;
  @Column('boolean') canSeeCustomers!: boolean;
  @Column('boolean') canDomains!: boolean;
  /** TM4: the most of the owner's credits this member's runs may spend a calendar month; null, no limit. */
  @Column(microsColumn({ nullable: true })) monthlyCreditLimitMicros!: number | null;
  @Column('uuid', { nullable: true }) invitedBy!: string | null;
}

/** TEAMS-PLAN TM2 §5: an invite waiting for the invited address to accept. Accepting, declining or cancelling deletes
 * it; only the token's SHA-256 is kept. */
@Entity('project_member_invites')
@Index('project_member_invite_email', ['projectId', 'email'], { unique: true })
export class ProjectMemberInviteEntity extends BaseEntity {
  @Column('uuid') projectId!: string;
  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;
  /** Lowercased. */
  @Column('text') email!: string;
  @Column('text') role!: ProjectMemberRole;
  @Column('boolean') canPublish!: boolean;
  @Column('boolean') canSeeCustomers!: boolean;
  @Column('boolean') canDomains!: boolean;
  @Column('uuid') invitedBy!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invitedBy' })
  inviter!: UserEntity;
  @Index({ unique: true }) @Column('text') tokenHash!: string;
  @Column('timestamptz') expiresAt!: Date;
  @Column('timestamptz') lastSentAt!: Date;
  @Column('timestamptz', { nullable: true }) sentAt!: Date | null;
}
