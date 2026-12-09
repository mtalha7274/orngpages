import type { CodeVersionSource } from '@repo/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export const CODE_VERSION_SOURCES: CodeVersionSource[] = [
  'AI',
  'OWNER',
  'MIGRATION',
  'TEMPLATE',
  'REVERT',
  'IMPORT',
  'EXTERNAL',
];

/** One file a version touched: `before` is null for a new file, `after` null for a deleted one. */
export interface CodeVersionFileChange {
  path: string;
  before: string | null;
  after: string | null;
}

/** CODE-SITE-PLAN C2.1: every accepted edit of a site's code (The AI's, the owner's, a migration). Drives
 * Undo, "change it back", history and publishing. Only `revertedAt` is ever updated. */
@Entity('code_versions')
@Index(['projectId', 'createdAt'])
@Index('code_version_idempotency', ['runId', 'toolCallId'], {
  unique: true,
  where: `"runId" IS NOT NULL AND "toolCallId" IS NOT NULL`,
})
export class CodeVersionEntity extends AppendOnlyEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column('uuid', { nullable: true })
  parentVersionId!: string | null;

  @Column({ type: 'enum', enum: CODE_VERSION_SOURCES })
  source!: CodeVersionSource;

  @Column('uuid', { nullable: true })
  runId!: string | null;

  @Column({ type: 'text', nullable: true })
  toolCallId!: string | null;

  @Column('uuid', { nullable: true })
  userId!: string | null;

  @Column('text')
  summary!: string;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ type: 'jsonb' })
  files!: CodeVersionFileChange[];

  /** `data-section-id`s of the sections this version changed (preview highlighting). */
  @Column({ type: 'jsonb', default: [] })
  affectedSectionIds!: string[];

  @Column('int')
  contentVersion!: number;

  @Column('uuid', { nullable: true })
  revertsVersionId!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  revertedAt!: Date | null;

  /** MCP-SERVER-PLAN 4.5: the outside app that made an `EXTERNAL` change ("Claude Code"); null for every other source. */
  @Column({ type: 'text', nullable: true })
  externalClient!: string | null;
}
