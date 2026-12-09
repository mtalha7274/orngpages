import {
  BeforeInsert,
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { ProjectEntity } from './project.entity';

/** DYNAMIC-SITES-PLAN §5.1: live data, or the preview's own copy (§15). RLS matches it to `orngpages.env`. */
export type AppEnv = 'live' | 'preview';
export const APP_ENVS: AppEnv[] = ['live', 'preview'];

/**
 * DYNAMIC-SITES-PLAN §5.1: every record of every site's content collections (products, categories, variants), one
 * generic table. The collection's fields are defined in the site's `app/schema.json`; values live in `data`, except a
 * field of type `stock`, which lives in the typed `stock` column so it's decremented atomically and never goes below
 * zero. Read and written only through `withAppScope` (RLS for the app role, §3.4).
 *
 * The GIN index on `data` is created in its migration and only declared here (`synchronize: false`).
 */
@Entity('app_records')
@Check('app_records_stock_nonnegative', '"stock" IS NULL OR "stock" >= 0')
@Check('app_records_env', `"env" IN ('live', 'preview')`)
@Index('IDX_app_records_slug', ['projectId', 'env', 'collection', 'slug'], {
  unique: true,
  where: '"slug" IS NOT NULL AND "deletedAt" IS NULL',
})
@Index('IDX_app_records_position', ['projectId', 'env', 'collection', 'deletedAt', 'position'])
@Index('IDX_app_records_created', ['projectId', 'env', 'collection', 'createdAt'])
@Index('IDX_app_records_data', { synchronize: false })
export class AppRecordEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId', foreignKeyConstraintName: 'FK_app_records_project' })
  project!: ProjectEntity;

  @Column({ type: 'text' })
  env!: AppEnv;

  @Column({ type: 'text' })
  collection!: string;

  @Column({ type: 'jsonb', default: {} })
  data!: Record<string, unknown>;

  @Column('uuid', { nullable: true })
  createdBy!: string | null;

  /** The record's slug field, copied here for the unique index and `/shop/<slug>` lookups. */
  @Column({ type: 'text', nullable: true })
  slug!: string | null;

  /** Manual order (`order: "manual"`): fractional, so moving one record never rewrites the others. */
  @Column({ type: 'double precision', default: 0 })
  position!: number;

  /** The collection's `stock` field, if it has one. Null: not tracked (unlimited). */
  @Column({ type: 'integer', nullable: true })
  stock!: number | null;

  /** BUILD-DEPTH-PLAN BD2.1: a sample the AI added (a made-up product with a typical price); cleared when the owner
   * edits it. Lets the owner remove them all at once, and the publish check warn while any remain. */
  @Column({ type: 'boolean', default: false })
  sample!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  /** Deleted records stay 30 days so Undo can bring them back. */
  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @BeforeInsert()
  private assignId(): void {
    this.id ??= uuidv7();
  }
}
