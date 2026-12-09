import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import type { AppEnv } from './app-record.entity';
import { ProjectEntity } from './project.entity';

export type AppRecordChangeSource = 'OWNER' | 'AI' | 'IMPORT';

/** A record as it was (or became): everything Undo needs to put it back. */
export interface AppRecordSnapshot {
  collection: string;
  data: Record<string, unknown>;
  slug: string | null;
  position: number;
  stock: number | null;
  deletedAt: string | null;
  /** BUILD-DEPTH-PLAN BD2.1 (missing on older change rows). */
  sample?: boolean;
}

/**
 * DYNAMIC-SITES-PLAN §5.1, DY2.6: one row per record a change touched. Rows of one owner save or one AI tool call share a
 * `changeSetId`, which is what Undo (`revert_change`) reverts. Kept 30 days.
 */
@Entity('app_record_changes')
@Check('app_record_changes_env', `"env" IN ('live', 'preview')`)
@Check('app_record_changes_source', `"source" IN ('OWNER', 'AI', 'IMPORT')`)
@Index('IDX_app_record_changes_set', ['projectId', 'changeSetId'])
@Index('IDX_app_record_changes_created', ['projectId', 'env', 'createdAt'])
export class AppRecordChangeEntity extends AppendOnlyEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_record_changes_project' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  env!: AppEnv;

  @Column('uuid')
  changeSetId!: string;

  /** No foreign key: the record may be gone for good, and Undo can recreate it from `before`. */
  @Column('uuid')
  recordId!: string;

  /** Null: the change created the record. */
  @Column({ type: 'jsonb', nullable: true })
  before!: AppRecordSnapshot | null;

  /** Null: the change deleted the record for good (soft deletes keep a snapshot with `deletedAt`). */
  @Column({ type: 'jsonb', nullable: true })
  after!: AppRecordSnapshot | null;

  @Column({ type: 'text' })
  source!: AppRecordChangeSource;

  @Column('uuid', { nullable: true })
  runId!: string | null;

  /** The owner's user id for owner saves; null for the AI and imports. */
  @Column('uuid', { nullable: true })
  actorUserId!: string | null;
}
