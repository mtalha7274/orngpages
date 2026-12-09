import { SECTION_SCHEMA_VERSION, type SectionContent } from '@repo/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { ProjectEntity } from './project.entity';

// TODO Phase 2: multi-page sites (an "About"/"Services" page beyond the single scrolling home page) would
// add a `pageId`/`slug` column here and to `order`'s uniqueness scope — every section is implicitly on the
// one page a project has today.
@Entity('page_sections')
@Index(['projectId', 'order'])
@Check('page_section_order_nonnegative', '"order" >= 0')
export class PageSectionEntity extends BaseEntity {
  @Column('uuid')
  projectId!: string;

  @ManyToOne(() => ProjectEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project!: ProjectEntity;

  /** SectionType from the `@repo/shared` registry. Not a DB enum: validated at the app boundary (B2.2.2). */
  @Column()
  type!: string;

  @Column()
  variant!: string;

  /** Dense 0..n-1, rewritten in a transaction on reorder. */
  @Column('int')
  order!: number;

  /** Validated against `registry[type].schema` at the app boundary (B2.2.2). */
  @Column({ type: 'jsonb' })
  content!: SectionContent;

  @Column({ type: 'boolean', default: true })
  isVisible!: boolean;

  /** Optimistic concurrency. */
  @Column({ type: 'int', default: 1 })
  version!: number;

  /** Which `SECTION_SCHEMA_VERSION` this row's `content` was validated against (B5.6.1). */
  @Column({ type: 'int', default: SECTION_SCHEMA_VERSION })
  schemaVersion!: number;
}
