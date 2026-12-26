import type { BackendChangeKind, BackendChangeStatus, BackendStatus } from '@repo/shared/backend';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { AgentRunEntity } from './agent-run.entity';
import { McpGrantEntity } from './mcp.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

/**
 * EXTERNAL-BACKEND-PLAN EB2.1: one owner's approval of one Supabase organization. The tokens are sealed with the site
 * secrets' master keys (`site-secrets.crypto.ts`, additional data `supabase:<id>:<keyVersion>`) and never leave the
 * api and the worker.
 */
@Entity('supabase_connections')
@Index('UQ_supabase_connections_user_org', ['userId', 'organizationSlug'], { unique: true })
export class SupabaseConnectionEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('text')
  organizationSlug!: string;

  @Column('text')
  organizationName!: string;

  @Column('text')
  keyVersion!: string;

  @Column('bytea')
  iv!: Buffer;

  @Column('bytea')
  ciphertext!: Buffer;

  @Column('bytea')
  authTag!: Buffer;

  /** `revoked`: Supabase refused our tokens; the owner approves again. */
  @Column({ type: 'text', default: 'ok' })
  status!: 'ok' | 'revoked';
}

/** EB2: the owner's Supabase project one of their projects uses. The data in it is never ours to delete. */
@Entity('project_backends')
export class ProjectBackendEntity extends BaseEntity {
  @Index('UQ_project_backends_project', { unique: true })
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** Null once the approval it was connected with is gone: the site works on, we can't change the backend. */
  @Index('IDX_project_backends_connection')
  @Column({ type: 'uuid', nullable: true })
  connectionId!: string | null;

  @ManyToOne(() => SupabaseConnectionEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'connectionId' })
  connection!: SupabaseConnectionEntity | null;

  /** Supabase's id for the project (`SUPABASE_REF_RE`); its address is always built from it. */
  @Index('IDX_project_backends_ref')
  @Column('text')
  ref!: string;

  @Column('text')
  name!: string;

  @Column({ type: 'text', nullable: true })
  region!: string | null;

  @Column({ type: 'text', default: 'starting' })
  status!: BackendStatus;

  /** When Supabase began making or waking it; null once it's up. */
  @Column({ type: 'timestamptz', nullable: true })
  startingSince!: Date | null;

  /** The key every visitor's browser gets; public by design. Null until the project is up. */
  @Column({ type: 'text', nullable: true })
  publishableKey!: string | null;

  @Column({ type: 'boolean', nullable: true })
  freePlan!: boolean | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastCheckedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  lastError!: string | null;

  /** EB6.4: the project's own addresses in Supabase's allowed list, so an old one can be taken out again. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  addresses!: string[];

  /** EB6.2: when the daily check looks again. */
  @Index('IDX_project_backends_next_check')
  @Column({ type: 'timestamptz', default: () => 'now()' })
  nextCheckAt!: Date;

  /** When its access rules were last read for the daily check. */
  @Column({ type: 'timestamptz', nullable: true })
  rulesCheckedAt!: Date | null;

  /** The problems the owner was told about and that are still there, so each is said once. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  reported!: string[];
}

/**
 * EB4: every change to an owner's backend: what exactly was run, what we found risky in it, and who said yes. Kept
 * after a disconnect (it's the history), gone with the project.
 */
@Entity('backend_changes')
@Index('IDX_backend_changes_project', ['projectId', 'id'])
@Index('UQ_backend_changes_key', ['projectId', 'idempotencyKey'], { unique: true })
export class BackendChangeEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column('text')
  ref!: string;

  @Column('text')
  kind!: BackendChangeKind;

  @Column('text')
  name!: string;

  /** What the AI says it does, for the owner. */
  @Column('text')
  summary!: string;

  @Column('text')
  status!: BackendChangeStatus;

  /** A database change's exact SQL (without our own closing check) and the SQL that reverses it. */
  @Column({ type: 'text', nullable: true })
  sql!: string | null;

  @Column({ type: 'text', nullable: true })
  rollback!: string | null;

  /** sha256 of what will run: the SQL, or a function's files. A yes counts for this and nothing else. */
  @Column('text')
  sha256!: string;

  /** Why it needs the owner's yes, in plain words; empty: it didn't. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  risks!: string[];

  /** What the kind needs to run it later (a function's access, schedule and files). */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  payload!: Record<string, unknown>;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @Column({ type: 'uuid', nullable: true })
  grantId!: string | null;

  @ManyToOne(() => McpGrantEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'grantId' })
  grant!: McpGrantEntity | null;

  @Column({ type: 'text', nullable: true })
  clientName!: string | null;

  /** EB9.1: the run of our own chat that asked (no connection then); the owner's answer goes back to its chat. */
  @Column({ type: 'uuid', nullable: true })
  agentRunId!: string | null;

  @ManyToOne(() => AgentRunEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'agentRunId' })
  agentRun!: AgentRunEntity | null;

  /** Whose connection asked (a team member's own AI, or the owner's). */
  @Column({ type: 'uuid', nullable: true })
  actorUserId!: string | null;

  /** The card in the project log that asks for the yes. */
  @Column({ type: 'uuid', nullable: true })
  logEntryId!: string | null;

  @Column({ type: 'uuid', nullable: true })
  decidedBy!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt!: Date | null;

  /** An unanswered yes stops counting then. */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  appliedAt!: Date | null;

  /** The same key again returns this row instead of running twice. */
  @Column({ type: 'text', nullable: true })
  idempotencyKey!: string | null;

  /** The change ran and its file is saved in the project (a job finishes the ones that ran but weren't saved). */
  @Column({ type: 'boolean', default: false })
  saved!: boolean;
}

export interface BackendStepValue {
  label: string;
  value: string;
}

/** EB4: one thing only the owner can do, with exact steps and values to copy. */
@Entity('backend_steps')
@Index('IDX_backend_steps_project', ['projectId', 'id'])
@Index('UQ_backend_steps_key', ['projectId', 'key'], { unique: true })
export class BackendStepEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** The same key again updates the step instead of adding a second one. */
  @Column('text')
  key!: string;

  @Column('text')
  title!: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  steps!: string[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  values!: BackendStepValue[];

  @Column({ type: 'text', nullable: true })
  url!: string | null;

  /** The step is to save this key on the Secrets page: done once it's there. */
  @Column({ type: 'text', nullable: true })
  secretName!: string | null;

  @Column({ type: 'text', nullable: true })
  clientName!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  doneAt!: Date | null;
}
