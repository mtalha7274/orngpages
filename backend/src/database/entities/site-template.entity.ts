import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../base.entity';
import { microsColumn } from '../micros-column';

/**
 * A site template: a finished code site an owner can start from instead of a first AI build. Only an edition that
 * offers templates uses this table (the hosted product, OPEN-SOURCE-PLAN OS2.5); it stays here with the core's
 * migrations. The price and `published` are kept when a new design is uploaded for the same slug.
 */
@Entity('site_templates')
export class SiteTemplateEntity extends BaseEntity {
  @Index('site_templates_slug', { unique: true })
  @Column('text')
  slug!: string;

  @Column('text')
  name!: string;

  @Column('text')
  category!: string;

  @Column('text')
  description!: string;

  /** Replaced with the owner's business name in `site.json` when the template is used. */
  @Column('text')
  sampleBusinessName!: string;

  /** The site's own files (no managed scaffold), path → content. */
  @Column('jsonb')
  files!: Record<string, string>;

  /** Pages for the gallery, in menu order. */
  @Column('jsonb')
  pages!: { path: string; label: string }[];

  @Column({ type: 'text', nullable: true })
  thumbnailUrl!: string | null;

  /** Micro-dollars, like every credit amount (1 credit = 10,000). */
  @Column(microsColumn())
  priceMicros!: number;

  @Column({ type: 'boolean', default: false })
  published!: boolean;

  @Column({ type: 'integer', default: 0 })
  sortOrder!: number;

  @Column({ type: 'integer', default: 0 })
  useCount!: number;
}
