import type { PackageJobStatus, PackagePreamble } from '@repo/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';
import { UserEntity } from './user.entity';

/** One uploaded part of an import (OS6.14): its number (from 1), S3's ETag, its size and SHA-256. */
export interface PackagePart {
  n: number;
  etag: string;
  bytes: number;
  sha256: string;
}

/**
 * SELF-HOSTED-TO-HOSTED OS6.5, OS6.14, OS6.22: one export or import of a project file. An export is built by the
 * worker into the private `sites` bucket (`packages/<id>/…`) and kept a day. An import's file comes up in parts
 * (an S3 multipart upload), then the worker reads it into a new project. Rows go a week after they end; the stored
 * file as soon as it's not needed (`PackageSweepService`).
 */
@Entity('project_packages')
@Index('IDX_project_packages_user', ['userId', 'createdAt'])
@Index('IDX_project_packages_package', ['userId', 'packageId'])
@Index('IDX_project_packages_expires', ['expiresAt'])
@Check('project_packages_direction', `"direction" IN ('export', 'import')`)
@Check(
  'project_packages_status',
  `"status" IN ('uploading', 'queued', 'working', 'done', 'failed', 'cancelled', 'expired')`,
)
export class ProjectPackageEntity extends BaseEntity {
  @Column('uuid')
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: UserEntity;

  @Column('text')
  direction!: 'export' | 'import';

  @Column('text')
  status!: PackageJobStatus;

  /** Export: the project exported. Import: the project made, once it exists. */
  @Column('uuid', { nullable: true })
  projectId!: string | null;

  @ManyToOne(() => ProjectEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity | null;

  @Column({ type: 'text', nullable: true })
  projectName!: string | null;

  /** The file's own id (its preamble): a retry of the same file resumes the first import. */
  @Column('uuid')
  packageId!: string;

  @Column('text')
  fileName!: string;

  /** Where the file is (`packages/<id>/project.orngpages` in the `sites` bucket); null once removed. */
  @Column({ type: 'text', nullable: true })
  storageKey!: string | null;

  /** Import: the S3 multipart upload, until it's completed or aborted. */
  @Column({ type: 'text', nullable: true })
  uploadId!: string | null;

  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  parts!: PackagePart[];

  @Column({
    type: 'bigint',
    nullable: true,
    transformer: { to: (v) => v, from: (v) => (v === null ? null : Number(v)) },
  })
  bytes!: number | null;

  /** Import: the file's preamble as the browser read it (checked again from the file itself). */
  @Column({ type: 'jsonb', nullable: true })
  preamble!: PackagePreamble | null;

  @Column({ type: 'boolean', default: false })
  encrypted!: boolean;

  @Column({ type: 'boolean', default: false })
  people!: boolean;

  @Column({ type: 'text', nullable: true })
  step!: string | null;

  @Column({ type: 'int', nullable: true })
  done!: number | null;

  @Column({ type: 'int', nullable: true })
  total!: number | null;

  /** Why it failed, in the owner's words. */
  @Column({ type: 'text', nullable: true })
  error!: string | null;

  /** What the owner should know: images left behind, secrets to fill in, values that didn't fit. */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  notes!: string[];

  /** When the stored file goes (an export's download, an unfinished upload). */
  @Column({ type: 'timestamptz' })
  expiresAt!: Date;
}
