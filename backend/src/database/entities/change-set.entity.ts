import type { ChangeOperation } from '@repo/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export type ChangeSource = 'AI' | 'USER' | 'TEMPLATE' | 'REVERT' | 'SYSTEM';
export const CHANGE_SOURCES: ChangeSource[] = ['AI', 'USER', 'TEMPLATE', 'REVERT', 'SYSTEM'];

/** Append-only: drives Undo, "change it back" and changelog.md (B5.5, B7.4.4). */
@Entity('change_sets')
@Index(['projectId', 'createdAt'])
@Index('change_set_idempotency', ['runId', 'toolCallId'], {
  unique: true,
  where: `"runId" IS NOT NULL AND "toolCallId" IS NOT NULL`,
})
export class ChangeSetEntity extends AppendOnlyEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column('uuid', { nullable: true })
  runId!: string | null;

  @Column({ type: 'text', nullable: true })
  toolCallId!: string | null;

  @Column({ type: 'enum', enum: CHANGE_SOURCES })
  source!: ChangeSource;

  @Column()
  summary!: string;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'jsonb' })
  operations!: ChangeOperation[];

  @Column('int')
  contentVersion!: number;

  @Column('uuid', { nullable: true })
  revertsChangeSetId!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  revertedAt!: Date | null;
}
