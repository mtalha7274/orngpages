import {
  BeforeInsert,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { ProjectEntity } from './project.entity';

export type HistoryType = 'BRAND' | 'CONTENT' | 'CHANGELOG';
export const HISTORY_TYPES: HistoryType[] = ['BRAND', 'CONTENT', 'CHANGELOG'];

/** brand.md / content.md / changelog.md, one row per type (B7.4). */
@Entity('project_histories')
@Unique(['projectId', 'type'])
export class ProjectHistoryEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column({ type: 'enum', enum: HISTORY_TYPES })
  type!: HistoryType;

  @Column({ type: 'text', default: '' })
  content!: string;

  /** CHANGELOG only: entries before this ChangeSet have been folded into a summary block (B7.4.5). */
  @Column('uuid', { nullable: true })
  compactedThroughChangeSetId!: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
