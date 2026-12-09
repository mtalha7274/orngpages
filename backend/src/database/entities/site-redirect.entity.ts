import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

export const SITE_REDIRECT_REASONS = ['rename', 'slug', 'owner', 'import'] as const;
export type SiteRedirectReason = (typeof SITE_REDIRECT_REASONS)[number];

/** ANALYTICS-SEO-PLAN AS1.7: an old address on a site that answers 301 with the new one. */
@Entity('site_redirects')
export class SiteRedirectEntity {
  @PrimaryColumn('uuid')
  projectId!: string;

  @PrimaryColumn('text')
  fromPath!: string;

  @Column('text')
  toPath!: string;

  @Column('text')
  reason!: SiteRedirectReason;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
