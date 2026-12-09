import type { AssetKind } from '@repo/shared/assets';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { AppendOnlyEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

export const ASSET_KINDS: AssetKind[] = ['UPLOAD', 'LOGO', 'STOCK', 'IMPORTED'];

export type AssetStatus = 'PENDING' | 'READY' | 'FAILED';
export const ASSET_STATUSES: AssetStatus[] = ['PENDING', 'READY', 'FAILED'];

export interface AssetAttribution {
  photographer: string;
  photographerUrl: string;
  pexelsUrl: string;
}

export interface AssetVariant {
  width: number;
  format: 'webp' | 'jpeg' | 'png';
  url: string;
}

/** An `assets` row is created (status `PENDING`) as soon as an upload URL is issued (B6.1.1) — this reserves
 * the row's id as the presigned key before the file exists, and gives async (worker) processing (B6.1.3) a
 * place to land its result. `READY` rows are what the rest of the app (sections, `AssetSchema`) sees. */
@Entity('assets')
@Index(['projectId'])
@Index(['projectId', 'stockPhotoId'], { unique: true, where: '"stockPhotoId" IS NOT NULL' })
export class AssetEntity extends AppendOnlyEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  @Column({ type: 'enum', enum: ASSET_KINDS })
  kind!: AssetKind;

  @Column({ type: 'enum', enum: ASSET_STATUSES, default: 'PENDING' })
  status!: AssetStatus;

  @Column({ type: 'text', nullable: true })
  storageKey!: string | null;

  @Column()
  url!: string;

  @Column()
  mimeType!: string;

  @Column({ type: 'int', nullable: true })
  width!: number | null;

  @Column({ type: 'int', nullable: true })
  height!: number | null;

  @Column({ type: 'int', nullable: true })
  sizeBytes!: number | null;

  @Column({ type: 'text', nullable: true })
  alt!: string | null;

  /** WebP variants (480/960/1600/2400) plus the 1600px JPEG fallback (B6.2.2). Empty until processed. */
  @Column({ type: 'jsonb', default: [] })
  variants!: AssetVariant[];

  /** Dominant palette for logos, ≤5 hex strings (B6.2.3). */
  @Column({ type: 'jsonb', default: [] })
  palette!: string[];

  @Column({ type: 'jsonb', nullable: true })
  attribution!: AssetAttribution | null;

  /** Pexels photo id, set for `kind=STOCK` — the unique index above dedupes imports per project (B6.4.3). */
  @Column({ type: 'text', nullable: true })
  stockPhotoId!: string | null;
}
