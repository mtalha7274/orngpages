import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ProjectEntity } from './project.entity';

/** CODE-SITE-PLAN C2.1: the current contents of one file of a project's site code. */
@Entity('project_files')
export class ProjectFileEntity {
  @PrimaryColumn('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @PrimaryColumn('text')
  path!: string;

  @Column('text')
  content!: string;

  /** The version that last wrote this file. */
  @Index()
  @Column('uuid')
  versionId!: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
